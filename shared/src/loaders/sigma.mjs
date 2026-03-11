import path from 'path'
import * as prettier from 'prettier'
import { isError } from '../utils.mjs'
import { hash } from '../crypto.mjs'
import { mkdir, readYamlFile, rm, writeFile } from '../fs.mjs'
import { globFilesFromRepo } from './git.mjs'
import { Report } from './report.mjs'

/**
 * Wrapper method that ensures all sigma data is loaded
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} log - The logger object
 * @param {object} utils - The utils object
 */
export async function loadSigmaSeedData(settings, log, utils) {
  // We use this to report back
  const report = new Report(log)

  // Get the list of modules that are in scope
  const modulesInScope = await getModulesInScope(utils, report)
  report.set('modulesInScope', modulesInScope)

  // Load field mappings
  const fields = await ensureSigmaFieldData(settings, report)
  // Load logsource/subscription mappings
  const subs = await ensureSigmaSubsData(settings, report)
  // Load rules themselves
  await ensureSigmaRulesData(settings, { fields, subs, modulesInScope }, report)

  return report.load()
}

/*
 * Helper method to load the list of modules that are in scope
 *
 * If a processor subscribes to a module that is not in scope
 * it will not be loaded. This way, we can load a large bunch
 * of Sigma rules, but only load the ones that are relevant to our data.
 *
 * @param {object} utils - The utils object
 * @return {array} modules - The list of modules in scope
 */
async function getModulesInScope(utils, report) {
  // Load explicit modules from the settings
  const settingsModules = utils.getSettings(`services.tap.scope.modules`, [])

  // Load inventory modules from the database
  let inventoryModules = []
  const [status, result] = await utils.db.read(`SELECT mod FROM inventory_mods`)
  if (status === 200 && Array.isArray(result?.results?.[0].values)) {
    const modules = result.results[0].values.map((entry) => entry[0])
    inventoryModules = modules && Array.isArray(modules) ? modules : []
  } else {
    report.error(`Failed to load inventory modules`)
  }

  // Merge both, and make it unique via a set
  return [...new Set([...inventoryModules, ...settingsModules])]
}

/**
 * This will load ensure Sigma field mappings are on disk.
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} report - The report object
 * @return {object} fields - The sigma field mapping data
 */
async function ensureSigmaFieldData(settings, report) {
  // Load field data
  const fields = await loadSigmaFieldData(settings, report)

  // Write field data to disk (no need to await this)
  writeSigmaArtifact('fields', fields, report)

  return fields
}

/**
 * This will load Sigma field mappings.
 *
 * These map Sigma field names to ECS as used by Morio
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} report - The report object
 * @return {object} fields - The sigma field mapping data
 */
async function loadSigmaFieldData(settings, report) {
  const fields = {}
  const globs = loadSigmaSeedGlobs('fields', settings, report)
  await sigmaGlobIterator(
    globs,
    (data) => {
      if (data) report.incr(`field_files`)
      // Fields is a const so we cannot re-assign it
      for (const [key, val] of Object.entries(data)) {
        fields[key] = val
        report.incr(`field_blocks`)
      }
    },
    report
  )

  // Return field data, after resolving any includes
  return resolveYamlIncludes(fields, report)
}

/**
 * Function to resolve YAML includes
 *
 * People can use an _include key to include a top-level field mapping.
 * Includes are not part of the YAML standard,
 * so this is a specific way to include field mappings.
 *
 * Since the _include can point to something that itself has an _include
 * we cannot do this in a single pass.
 *
 * @param {object} fields - The fields data as loaded from YAML
 * @param {object} report - The report object
 * @return {object} fields - The (mutated) sigma field mapping data
 */
function resolveYamlIncludes(fields, report) {
  let pre = true
  let post = false
  let passes = 0
  // Avoid an endless loop
  while (pre !== post && passes < 4) {
    passes++
    report.incr(`field_include_passes`)
    pre = hash(JSON.stringify(fields))
    for (const type of Object.keys(fields)) {
      for (const [key, val] of Object.entries(fields[type])) {
        if (key === '_include' && typeof fields[val] === 'object') {
          fields[type] = { ...fields[val], ...fields[type] }
          // Do not delete _include here to handle nested includes
        }
      }
    }
    post = hash(JSON.stringify(fields))
  }

  // Now clean up the _include entries
  for (const type of Object.keys(fields)) {
    if (fields[type]?._include) {
      delete fields[type]._include
      report.incr(`field_includes`)
    }
  }

  return fields
}

/**
 * This will load ensure Sigma subscription mappings are on disk.
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} report - The report object
 * @return {object} subs - The sigma subs mapping data
 */
async function ensureSigmaSubsData(settings, report) {
  // Load subscription data
  const subs = await loadSigmaSubsData(settings, report)

  // Write subscription data to disk
  await writeSigmaArtifact('subs', subs, report)

  return subs
}

/**
 * This will load Sigma subscription mappings.
 *
 * These map Sigma rules to a Morio topic/module/dataset
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} report - The report object
 * @return {object} subs - The sigma subs mapping data
 */
async function loadSigmaSubsData(settings, report) {
  const subs = new Set()
  const globs = loadSigmaSeedGlobs('subs', settings, report)
  await sigmaGlobIterator(
    globs,
    (data) => {
      if (Array.isArray(data)) {
        report.incr(`subs_files`)
        subs.add(...data)
        data.forEach(() => report.incr(`subs_blocks`))
      }
    },
    report
  )

  // Return subs data as array
  return [...subs]
}

/**
 * This will ensure Sigma rule mappings are on disk.
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} data
 * @param {object} data.fields - The sigma field mapping data
 * @param {object} data.subs - The sigma subs mapping data
 * @param {object} report - The report object
 * @return {object} result - The rules data as well as processor file data
 */
async function ensureSigmaRulesData(settings, data, report) {
  // Load rules data
  const { rules, files } = await loadSigmaRulesData(settings, data, report)

  /*
   * Write rules data to disk
   * We don't currently have any use for this rules data,
   * but we have it, so let's write it to disk anyway.
   * We might revisit this choice at a later data
   */
  await writeSigmaArtifact('rules', rules, report)

  /*
   * Write the stream processors to disk
   */
  await writeSigmaProcessors(files, report)

  return { rules, files }
}

/**
 * This will load Sigma rules.
 *
 * These Sigma rules will be transformed to Morio stream processor code
 *
 * @param {object} setting - The settings object, we need access to preseed settings
 * @param {object} data
 * @param {object} data.fields - The sigma field mapping data
 * @param {object} data.subs - The sigma subs mapping data
 * @param {object} log - The logger object
 * @param {object} report - The report object we will mutate
 * @return {object} result - The rules data as well as processor file data
 */
async function loadSigmaRulesData(settings, { fields, subs, modulesInScope }, report) {
  const rules = {}
  const files = {}

  const globs = loadSigmaSeedGlobs('rules', settings, report)
  await sigmaGlobIterator(
    globs,
    async (rule) => {
      if (rule) report.incr(`rules_files`)
      if (rules[rule.id]) report.warn(`Duplicate Sigma rule ID: ${rule.id}`)
      else report.incr(`rules_count`)
      rules[rule.id] = rule
      /*
       * Figure out what topics/modules/datasets to subscribe to
       * If we can't figure it out, we do not attempt to compile
       */
      const subscription = resolveSigmaRuleSubscription(rule, subs, report)
      if (!subscription) {
        report.incr('no_subscription_data')
        report.add('no_subscription_data', rule.id)
        return
      }
      /*
       * Only keep processors that subscribe to modules in scope
       */
      if (!isModuleInScope(subscription, modulesInScope)) {
        report.incr('module_out_of_scope')
        report.add('module_out_of_scope', rule.id)
        return
      }
      /*
       * Figure out the field mapping to use
       */
      const fieldmap = resolveSigmaRuleFieldMapping(rule, fields, report)

      /*
       * Now (attempt to) compile the rule
       */
      const processor = await compileSigmaRule(rule, subscription, fieldmap, report)
      if (processor && !isError(processor)) {
        report.incr(`rules_compiled`)
        files[rule.id] = processor
      } else report.incr(`rules_not_compiled`)
    },
    report
  )

  // Return data
  return { rules, files }
}

/**
 * Compiles a Sigma rule into (the source code of) a Morio stream processor
 *
 * @param {object} rule - The Sigma rules as a parsed YAML object
 * @param {object} subscription - The rule subscription data
 * @param {object} fieldmap - Maps sigma fields to ESC fields
 * @param {object} report - The report object we'll mutate
 * @returns {object} result - An object with props: success, code, error
 */
export async function compileSigmaRule(rule = {}, subscription = {}, fieldmap = {}, report) {
  let processor
  try {
    processor = compileSigmaRuleDetection(rule, fieldmap, report)
  } catch (err) {
    report.add('compile_failed', rule.id)
    return err
  }
  if (!processor || isError(processor)) return processor

  // Apply manual formatting
  const code = formatSigmaRuleProcessor(
    {
      id: rule.id ?? `no-sigma-id-${Date.now()}`,
      title: rule.title ?? 'Untitled Sigma Rule',
      level: rule.level ?? 'medium',
      tags: rule.tags ?? [],
      author: rule.author ?? '',
      date: rule.date ?? '',
      status: rule.status ?? '',
      ...subscription,
    },
    processor
  )

  // Check code & apply automated formatting
  let pretty = false
  try {
    pretty = await prettier.format(code, { parser: 'babel' })
  } catch (err) {
    // This almost certainly means the code contains errors
    report.incr('compiled_code_failed_to_load')
    report.add('compiled_code_failed_to_load', rule.id)
    return err
  }

  return typeof pretty === 'string' ? pretty : false
}

/**
 * A helper method to determine if a subscription is in scope
 *
 * @param {object} subscription - The subscription data
 * @param {array} modulesInScope - The list of in-scope modules
 * @return {bool} inScope - true if in scope, false if not
 */
function isModuleInScope(subscription, modulesInScope) {
  if (typeof subscription.module === 'string') {
    return modulesInScope.includes(subscription.module) ? true : false
  }
  if (Array.isArray(subscription.modules)) {
    for (const module of subscription.modules) {
      if (modulesInScope.includes(module)) return true
    }
  }

  return false
}

/**
 * Resolves a Morio stream processor subscription for a given Sigma rule
 *
 * @param {object} rule - The Sigma rule as a parsed YAML object
 * @param {subs} subs - The Sigma subs mapping data
 * @param {object} report - The report object we'll mutate
 */
export function resolveSigmaRuleSubscription(rule = {}, subs = [], report) {
  /*
   * Keep track of results in the report
   */
  const logsource = {
    product: rule.logsource.product || undefined,
    category: rule.logsource.category || undefined,
    service: rule.logsource.service || undefined,
  }

  /*
   * Sigma allows metadata in extra/arbitrary fields.
   * Rule authors can set topic(s), module(s), and dataset(s)
   * under the morio key to facilitate integration.
   * If they exists, we use them and return early
   */
  const morio = {}
  for (const type of ['topic', 'module', 'dataset']) {
    if (rule.morio?.[type] && typeof rule.morio[type] === 'string')
      morio[`${type}s`] = [rule.morio[type]]
    else if (rule.morio?.[`${type}s`] && Array.isArray(rule.morio[`${type}s`]))
      morio[`${type}s`] = rule.morio[`${type}s`]
  }
  // You need at least topic and module for your stream processor to load
  if (morio.topics && morio.modules) {
    report.sadd('subs_ok', { sigma: logsource, morio })
    return morio
  }

  /*
   * Historically, many rules do not have any Morio integration data
   * So we have to try to figure it out somehow based on the logsource data
   * For this, we relay on the Morio subscription mapping data stored in subs
   */
  for (const mapping of subs) {
    const { product, category, service } = mapping.sigma
    if (
      (product === undefined || product === rule.logsource.product) &&
      (category === undefined || category === rule.logsource.category) &&
      (service === undefined || service === rule.logsource.service)
    ) {
      report.sadd('subs_ok', { sigma: logsource, morio: mapping.morio })
      return mapping.morio
    }
  }

  // If we cannot figure it out, return false (the rule will not be loaded)
  report.sadd('no_subscription_data', logsource)
  report.incr(`rules_no_subcription_data`)

  return false
}

/**
 * Resolves a ESC field mapping for a given Sigma rule
 *
 * @param {object} rule - The Sigma rule as a parsed YAML object
 * @param {object} fields - The Sigma field mapping data
 * @param {object} report - The report object we'll mutate
 */
export function resolveSigmaRuleFieldMapping(rule = {}, fields = {}, report) {
  const { product, category, service } = rule.logsource

  // We consider multiple options here, letting the more specific key win
  const best = [
    product && category ? `${product}.${category}` : null,
    product && service ? `${product}.${service}` : null,
    product ?? null,
    'base',
  ]
    .filter(Boolean)
    .map((key) => fields[key])
    .find((entry) => entry !== undefined)

  if (best) {
    report.sadd('fields_ok', { sigma: { product, category, service }, morio: best })
    return best
  } else {
    report.sadd('fields_based')
    return fields.base
  }
}

function formatSigmaRuleProcessor(info, processor) {
  // Some vars we'll use in our code output
  const safeTitle = info.title.replace(/`/g, "'") // A closing ` to avoid code highlighting issues
  const tagsComment = info.tags.length ? `\n * Tags:   ${info.tags.join(', ')}` : ''
  const authorComment = info.author ? `\n * Author: ${info.author}` : ''
  const dateComment = info.date ? `\n * Date:   ${info.date}` : ''

  // Return our processor source code
  return `/**
 * This file is auto-generate by Morio
 *
 * [Sigma] ${safeTitle}
 * Rule:   ${info.id}
 * Level:  ${info.level}${authorComment}${dateComment}${tagsComment}
 */
export default {
  id:       ${JSON.stringify('sigma_' + info.id)},
  info:     ${JSON.stringify(`[Sigma/${info.level}] ${safeTitle}`)},
  topics:   ${JSON.stringify(info.topics)},
  modules:  ${JSON.stringify(info.modules)},
  datasets: ${JSON.stringify(info.datasets)},
  handler({ topic, module, dataset, data, tools }) {
    function _detect(data) { ${processor} }
    if (_detect(data)) {
      tools.sigma.detect({
        rule:    ${JSON.stringify(info.id)},
        title:   ${JSON.stringify(info.title)},
        level:   ${JSON.stringify(info.level)},
        tags:    ${JSON.stringify(info.tags)},
        data,
      })
    }
  }
}
`
}

/**
 * Compiles a Sigma detection block into a JS function body string.
 *
 * @param {object} rule  - The rule as a parsed YAML object
 * @param {object} fields - The Sigma field mapping data
 * @param {object} report - The report object
 * @returns {string|object} processor - The JS lines that form the body of a stream processor handler function, an object with an error key if it goes wrong
 */
export function compileSigmaRuleDetection(rule, fields, report) {
  // Some sanity checks
  const { detection } = rule
  if (!detection || typeof detection !== 'object') {
    report.incr(`rules_no_detection`)
    report.info(`Sigma rule ${rule.id} has an invalid detection block`)
    return false
  }
  const { condition, ...selections } = detection
  if (!condition) {
    report.incr(`rules_no_condition`)
    report.info(`Sigma rule ${rule.id} lacks a detection condition`)
    return false
  }

  // Parse the condition into an AST (abstract syntax tree)
  const conditionAst = parseCondition(String(condition), report)
  if (!conditionAst || isError(conditionAst)) {
    report.incr(`rules_ast_error`)
    report.info(`Sigma rule ${rule.id} triggered an AST parser error`)
    return false
  }

  // Make sure we have selections
  if (Object.keys(selections).length === 0) {
    report.incr(`rules_no_selections`)
    report.info(`Sigma rule ${rule.id} lacks named selections`)
    return false
  }

  /*
   * Map each selection name to a JS variable name
   * We prefix these to avoid ending up with a reserved JS name
   */
  const selVarMap = {}
  for (const name of Object.keys(selections)) selVarMap[name] = `_sel_${name}`

  /*
   * Walk the selections and compile them to JS code
   * Then add them as a const assigment
   */
  const lines = []
  for (const [name, selObj] of Object.entries(selections)) {
    const expr = compileSelection(selObj, fields, report)
    lines.push(`  const ${selVarMap[name]} = ${expr}`)
  }

  /*
   * Now compile the entire condition AST into a JS expression
   */
  const condExpr = conditionAstToJs(conditionAst, selVarMap, Object.keys(selections), report)
  lines.push(`  return ${condExpr}`)

  // Return code as string
  return lines.join('\n')
}

/**
 * Resolves a Sigma abstract field name to an array-of-keys path using the
 * provided fieldMapping. Falls back to the raw field name (single key) and
 * records a warning so the caller can decide what to do.
 */
function resolveField(sigmaField, fieldMapping, report) {
  if (fieldMapping) {
    const mapped = fieldMapping[sigmaField]
    if (mapped !== undefined) {
      // Mapping values can be:
      //   string  → split on '.' (standard ECS notation)
      //   array   → already a key array (use when a key contains dots)
      return Array.isArray(mapped) ? mapped : mapped.split('.')
    }
  }
  report.warn(`No field mapping for '${sigmaField}' – using raw field name which is unlikely to yield good results`)

  return [sigmaField]
}

/**
 * Emit a JS expression that safely traverses a path in `data`.
 * Uses the tools.get() helper that is injected into every generated processor.
 */
function fieldExpr(path) {
  return `tools.get(data, ${JSON.stringify(path)})`
}

// Value / modifier sets
const STRING_MODIFIERS = new Set(['contains', 'startswith', 'endswith', 're', 'windash', 'cidr'])
const NUMERIC_MODIFIERS = new Set(['lt', 'lte', 'gt', 'gte'])
const UNSUPPORTED_MODIFIERS = new Set(['base64', 'base64offset', 'utf16le', 'utf16be', 'wide'])

/**
 * Parse a Sigma field key like "CommandLine|contains|all" into:
 *   { field: 'CommandLine', modifiers: ['contains', 'all'] }
 */
function parseFieldKey(key) {
  const parts = key.split('|')
  return { field: parts[0], modifiers: parts.slice(1) }
}

/** Convert a Sigma wildcard pattern (*, ?) to a JS regex string */
function wildcardToRegexStr(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  return '^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$'
}

const hasWildcard = (s) => typeof s === 'string' && (s.includes('*') || s.includes('?'))

/**
 * Compile a single (field, modifiers, value) into a JS boolean expression.
 * `fExpr` is the already-generated expression that evaluates the field value.
 */
function compileSingleValue(fExpr, value, modifiers, report) {
  // null means the field must be absent / null
  if (value === null) return `(${fExpr} === null || ${fExpr} === undefined)`

  // Check for unsupported modifiers
  for (const m of modifiers) {
    if (UNSUPPORTED_MODIFIERS.has(m)) {
      report.warn(`Modifier '${m}' is not supported – condition may not evaluate correctly`)
    }
  }

  const primary = modifiers.find((m) => STRING_MODIFIERS.has(m) || NUMERIC_MODIFIERS.has(m))

  // Numeric comparisons
  if (NUMERIC_MODIFIERS.has(primary)) {
    const ops = { lt: '<', lte: '<=', gt: '>', gte: '>=' }
    return `(Number(${fExpr}) ${ops[primary]} ${JSON.stringify(value)})`
  }

  // Regex modifier – value IS the regex pattern
  if (primary === 're') {
    // Validate the regex at compile time so we fail loudly
    try {
      new RegExp(value)
    } catch (err) {
      report.warn(`Invalid regex: ${value} – ${err.message}`)
    }
    return `(typeof ${fExpr} === 'string' && /${value}/.test(${fExpr}))`
  }

  // CIDR
  if (primary === 'cidr') {
    return `tools.matchCidr(${fExpr}, ${JSON.stringify(value)})`
  }

  // Windash – normalise \ and / before matching
  const applyWindash = modifiers.includes('windash')
  const normalise = applyWindash ? `String(${fExpr}).replace(/\\\\/g, '/').toLowerCase()` : fExpr
  const normValue = applyWindash ? String(value).replace(/\\/g, '/').toLowerCase() : value

  if (primary === 'contains') {
    if (hasWildcard(normValue)) {
      const re = wildcardToRegexStr(normValue)
      return `(typeof ${fExpr} === 'string' && /${re}/i.test(${normalise}))`
    }
    return `(typeof ${fExpr} === 'string' && ${normalise}.includes(${JSON.stringify(normValue)}))`
  }

  if (primary === 'startswith') {
    if (hasWildcard(normValue)) {
      const re = wildcardToRegexStr(normValue)
      return `(typeof ${fExpr} === 'string' && /${re}/i.test(${normalise}))`
    }
    return `(typeof ${fExpr} === 'string' && ${normalise}.startsWith(${JSON.stringify(normValue)}))`
  }

  if (primary === 'endswith') {
    if (hasWildcard(normValue)) {
      const re = wildcardToRegexStr(normValue)
      return `(typeof ${fExpr} === 'string' && /${re}/i.test(${normalise}))`
    }
    return `(typeof ${fExpr} === 'string' && ${normalise}.endsWith(${JSON.stringify(normValue)}))`
  }

  // No string modifier → exact match (or wildcard → regex)
  if (typeof value === 'string' && hasWildcard(value)) {
    const re = wildcardToRegexStr(value)
    return `(typeof ${fExpr} === 'string' && /${re}/.test(${fExpr}))`
  }

  if (typeof value === 'string') {
    return `(${fExpr} === ${JSON.stringify(value)})`
  }

  // Numbers and booleans: also allow string representation (ECS sometimes
  // stores event codes as strings)
  if (typeof value === 'number' || typeof value === 'boolean') {
    return `(${fExpr} == ${JSON.stringify(value)})`
  }

  // Ending up here is not great
  report.warn(`Unexpected value type ${typeof value} for value ${JSON.stringify(value)}`)

  return `(${fExpr} === ${JSON.stringify(value)})`
}

/**
 * Compile a field key + its values into a JS boolean expression.
 * Multiple values are ORed unless the 'all' modifier is present.
 */
function compileFieldCondition(rawKey, values, fieldMapping, report) {
  const { field, modifiers } = parseFieldKey(rawKey)
  const path = resolveField(field, fieldMapping, report)
  const fExpr = fieldExpr(path)
  const allMode = modifiers.includes('all')

  const valueList = Array.isArray(values) ? values : [values]

  const exprs = valueList.map((v) => compileSingleValue(fExpr, v, modifiers, report))

  if (exprs.length === 1) return exprs[0]

  const joiner = allMode ? ' && ' : ' || '
  return `(${exprs.join(joiner)})`
}

/**
 * Compile one named selection object (or array of objects) into a JS
 * boolean expression.  Objects inside a selection are ANDed; a list of
 * objects is ORed (Sigma "list of maps" notation).
 */
function compileSelection(selectionObj, fieldMapping, report) {
  if (selectionObj === null || selectionObj === undefined) {
    report.warn('Null/undefined selection – treating as false')
    return 'false'
  }

  // List of maps → OR between each map
  if (Array.isArray(selectionObj)) {
    const exprs = selectionObj.map((item) => compileSelection(item, fieldMapping, report))
    if (exprs.length === 0) return 'false'
    if (exprs.length === 1) return exprs[0]
    return `(${exprs.join(' || ')})`
  }

  // Single map → AND across all field conditions
  const fieldExprs = Object.entries(selectionObj).map(([key, values]) =>
    compileFieldCondition(key, values, fieldMapping, report)
  )

  if (fieldExprs.length === 0) return 'true'
  if (fieldExprs.length === 1) return fieldExprs[0]
  return `(${fieldExprs.join(' && ')})`
}

// Condition AST → JS expression

// Expand a glob pattern against a list of selection names
function globMatch(pattern, names) {
  const re = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
  )
  return names.filter((n) => re.test(n))
}

function conditionAstToJs(ast, selVarMap, allNames, report) {
  switch (ast.type) {
    case 'ref': {
      const varName = selVarMap[ast.name]
      if (!varName) report.error(`Condition references unknown selection: '${ast.name}'`)
      return varName
    }

    case 'not':
      return `(!${conditionAstToJs(ast.expr, selVarMap, allNames, report)})`

    case 'and':
      return `(${conditionAstToJs(ast.left, selVarMap, allNames, report)} && ${conditionAstToJs(ast.right, selVarMap, allNames, report)})`

    case 'or':
      return `(${conditionAstToJs(ast.left, selVarMap, allNames, report)} || ${conditionAstToJs(ast.right, selVarMap, allNames, report)})`

    case 'quantifier': {
      const matched = globMatch(ast.pattern, allNames)
      if (matched.length === 0)
        report.error(
          `Quantifier '${ast.quant} of ${ast.pattern}' matched no selections (available: ${allNames.join(', ')})`
        )
      const refs = matched.map((n) => selVarMap[n])
      const joiner = ast.quant === 'all' ? ' && ' : ' || '
      return `(${refs.join(joiner)})`
    }

    default:
      report.error(`Unknown AST node type: ${ast.type}`)
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Sigma condition expression parser
 *
 * Parses condition strings like:
 *   "selection"
 *   "selection and not filter"
 *   "1 of selection_* and filter"
 *   "all of them"
 *   "(sel_a or sel_b) and not filter"
 *
 * Grammar (simplified):
 *   condition := or_expr
 *   or_expr   := and_expr ('or' and_expr)*
 *   and_expr  := not_expr ('and' not_expr)*
 *   not_expr  := 'not' not_expr | atom
 *   atom      := '(' condition ')' | quantifier | IDENT
 *   quantifier := ('1'|'any'|'all') 'of' ('them' | PATTERN)
 */

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------

const TOKEN = {
  AND: 'AND',
  OR: 'OR',
  NOT: 'NOT',
  OF: 'OF',
  THEM: 'THEM',
  LPAREN: 'LPAREN',
  RPAREN: 'RPAREN',
  ANY_QUANT: 'ANY_QUANT', // '1' or 'any'
  ALL_QUANT: 'ALL_QUANT', // 'all'
  IDENT: 'IDENT', // selection name (may include *)
}

function tokenize(input, report) {
  const tokens = []
  let i = 0

  while (i < input.length) {
    // skip whitespace
    if (/\s/.test(input[i])) {
      i++
      continue
    }

    if (input[i] === '(') {
      tokens.push({ type: TOKEN.LPAREN })
      i++
      continue
    }
    if (input[i] === ')') {
      tokens.push({ type: TOKEN.RPAREN })
      i++
      continue
    }

    // words and glob patterns (identifiers may contain * for quantifier patterns)
    if (/[\w*]/.test(input[i])) {
      let word = ''
      while (i < input.length && /[\w*]/.test(input[i])) word += input[i++]

      switch (word.toLowerCase()) {
        case 'and':
          tokens.push({ type: TOKEN.AND })
          break
        case 'or':
          tokens.push({ type: TOKEN.OR })
          break
        case 'not':
          tokens.push({ type: TOKEN.NOT })
          break
        case 'of':
          tokens.push({ type: TOKEN.OF })
          break
        case 'them':
          tokens.push({ type: TOKEN.THEM })
          break
        case '1':
        case 'any':
          tokens.push({ type: TOKEN.ANY_QUANT, value: word })
          break
        case 'all':
          tokens.push({ type: TOKEN.ALL_QUANT })
          break
        default:
          tokens.push({ type: TOKEN.IDENT, value: word })
      }
      continue
    }

    report.error(`Unexpected character '${input[i]}' in condition: "${input}"`)
  }

  return tokens
}

// ---------------------------------------------------------------------------
// Recursive-descent parser
// ---------------------------------------------------------------------------

/**
 * A recursive-descent parser for indivudual conditions
 *
 * @params {string} conditionStr - The condition string
 * @return {object} ast - Either the ast, or an error if it failed
 */
export function parseCondition(conditionStr, report) {
  const tokens = tokenize(String(conditionStr).trim(), report)
  let pos = 0

  const at = (type) => tokens[pos]?.type === type
  const eat = (type) =>
    at(type)
      ? tokens[pos++]
      : new Error(
          `Expected ${type} at position ${pos}, got ${tokens[pos]?.type ?? 'EOF'} in: "${conditionStr}"`
        )

  function parseOrExpr() {
    let left = parseAndExpr()
    while (at(TOKEN.OR)) {
      pos++
      left = { type: 'or', left, right: parseAndExpr() }
    }
    return left
  }

  function parseAndExpr() {
    let left = parseNotExpr()
    while (at(TOKEN.AND)) {
      pos++
      left = { type: 'and', left, right: parseNotExpr() }
    }
    return left
  }

  function parseNotExpr() {
    if (at(TOKEN.NOT)) {
      pos++
      return { type: 'not', expr: parseNotExpr() }
    }
    return parseAtom()
  }

  function parseAtom() {
    if (at(TOKEN.LPAREN)) {
      pos++
      const expr = parseOrExpr()
      const err = eat(TOKEN.RPAREN)
      if (isError(err)) return err
      return expr
    }

    // quantifier: (1|any|all) of (them|pattern)
    if (at(TOKEN.ANY_QUANT) || at(TOKEN.ALL_QUANT)) {
      const quant = at(TOKEN.ALL_QUANT) ? 'all' : 'any'
      pos++
      const err = eat(TOKEN.OF)
      if (isError(err)) return err

      if (at(TOKEN.THEM)) {
        pos++
        return { type: 'quantifier', quant, pattern: '*' }
      }

      const ident = eat(TOKEN.IDENT)
      if (isError(ident)) return ident
      return { type: 'quantifier', quant, pattern: ident.value }
    }

    // plain selection reference
    const ident = eat(TOKEN.IDENT)
    if (isError(ident)) return ident
    return { type: 'ref', name: ident.value }
  }

  const ast = parseOrExpr()

  if (pos !== tokens.length)
    report.error(
      `Unexpected token at pos ${pos}: ${JSON.stringify(tokens[pos])} in: "${conditionStr}"`
    )

  return ast
}

async function writeSigmaArtifact(file, data, report) {
  const targetFolder = '/etc/morio/shared/sigma'
  // Recreate folder to start with a clean slate
  let ok = await rm(targetFolder, { force: true, recursive: true })
  if (!ok) report.error(`Failed to remove folder ${targetFolder}`)
  ok = await mkdir(targetFolder)
  if (!ok) report.error(`Failed to create folder ${targetFolder}`)
  else
    ok = await writeFile(
      `${targetFolder}/${file}.mjs`,
      `export default ${file} = ${JSON.stringify(data, null, 2)}`,
      report.log
    )
  if (!ok) report.error(`Failed to write file ${targetFolder}/${file}.mjs`)

  return ok
}

async function writeSigmaProcessors(files, report) {
  const targetFolder = '/etc/morio/tap/processors/sigma'
  // Recreate folder to start with a clean slate
  let ok = await rm(targetFolder, { force: true, recursive: true })
  if (!ok) {
    report.error(`Failed to remove folder ${targetFolder}`)
    return false
  }
  ok = await mkdir(targetFolder)
  if (!ok) {
    report.error(`Failed to create folder ${targetFolder}`)
    return false
  }

  const promises = []
  for (const [uuid, content] of Object.entries(files))
    promises.push(writeFile(`${targetFolder}/sigma_rule_${uuid}.mjs`, content, report.log))
  const imp = []
  const exp = []
  for (const uuid of Object.keys(files)) {
    const name = `sigma_rule_${uuid.split('-').join('')}`
    const file = `sigma_rule_${uuid}.mjs`
    imp.push(`import ${name} from './${file}'`)
    exp.push(`  ${name},`)
  }

  promises.push(
    writeFile(
      `${targetFolder}/index.mjs`,
      [`// This file is auto-generated by Morio`, ...imp, ``, `export default [`, ...exp, `]`].join(
        '\n'
      ),
      report.log
    )
  )

  return await Promise.all(promises)
}

/**
 * Helper method to keep things DRY, returns globs from the seed config
 *
 * @param {string} type - The type of (sigma) seed config to check
 * @param {object} settings - The settings to check
 * @param {object} report - The report object
 */
function loadSigmaSeedGlobs(type, settings, report) {
  const globs = settings?.preseed?.sigma?.[type]
  if (!Array.isArray(globs) || globs.length < 1) {
    if (type === 'fields') report.warn(`No Sigma field mapping sources are configured`)
    else if (type === 'subs') report.warn(`No Sigma logsource mapping sources are configured`)
    else if (type === 'rules') report.warn(`No Sigma rule sources are configured`)
    return {}
  }

  return globs
}

/**
 * Helper method to keep things DRY, iterates over files in a repo based on the globs
 *
 * @param {array} globs - The list of globs from the seed settings
 * @param {function} handler - The function to call on each iteration
 * @param {object} report - The report object
 */
async function sigmaGlobIterator(globs, handler, report) {
  for (const entry of globs) {
    if (entry.slice(0, 4) === 'git:') {
      const [pattern, repo] = entry.slice(4).split('@')
      const { files } = await globFilesFromRepo(pattern, repo, '/etc/morio/shared')
      for (const sourceFile of files.filter((file) => path.extname(file) === '.yml').sort()) {
        const data = await readYamlFile(sourceFile, (err) =>
          report.error(`Failed to parse YAML file ${sourceFile}: ${err.msg}`)
        )
        handler(data, sourceFile)
      }
    }
  }

  return
}
