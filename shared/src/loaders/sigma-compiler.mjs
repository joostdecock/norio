import * as prettier from 'prettier'
import { isError } from '../utils.mjs'

// Some contants to use
const STRING_MODIFIERS = new Set(['contains', 'startswith', 'endswith', 're', 'windash', 'cidr'])
const NUMERIC_MODIFIERS = new Set(['lt', 'lte', 'gt', 'gte'])
const UNSUPPORTED_MODIFIERS = new Set(['base64', 'base64offset', 'utf16le', 'utf16be', 'wide'])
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
  report.sadd('subscription', subscription)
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
      settings: rule.morio?.settings ?? {},
      ...subscription,
    },
    processor,
    report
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

/*
 * Extracts topics subscription info from a Sigma rule and formats it properly
 *
 * @param {object} rule - The Sigma rule data
 * @return {array} topics - A list of topics to subscribe to
 */
function subscriptionTopics(rule) {
  if (rule.topic) return [rule.topic]
  if (rules.topics && array.isArray(rule.topics)) return []

  report.warn(`Unable to find subscription topics for Sigma rule ${rule.id}`)
  return []
}

/*
 * Extracts modules subscription info from a Sigma rule and formats it properly
 *
 * @param {object} rule - The Sigma rule data
 * @return {array} topics - A list of topics to subscribe to
 */
function subscriptionModules(rule) {
  if (rule.module) return [rule.module]
  if (rules.modules && array.isArray(rule.modules)) return []

  report.warn(`Unable to find subscription modules for Sigma rule ${rule.id}`)
  return []
}

/*
 * Extracts dataset subscription info from a Sigma rule and formats it properly
 *
 * @param {object} rule - The Sigma rule data
 * @return {array} topics - A list of topics to subscribe to
 */
function subscriptionDatasets(rule) {
  if (rule.dataset) return [rule.dataset]
  if (rules.datasets && array.isArray(rule.datasets)) return []

  // No datasets, no problem
  return undefined
}

function formatSigmaRuleProcessor(info, processor, report) {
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
  topics:   ${JSON.stringify(subscriptionTopics(info, report))},
  modules:  ${JSON.stringify(subscriptionModules(info, report))},
  datasets: ${JSON.stringify(subscriptionDatasets(info, report))},
  settings: ${JSON.stringify(info.settings)},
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
  },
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
function compileSigmaRuleDetection(rule, fields, report) {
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
      //   string  => split on '.' (standard ECS notation)
      //   array   => already a key array (use when a key contains dots)
      return Array.isArray(mapped) ? mapped : mapped.split('.')
    }
  }
  report.warn(
    `No field mapping for '${sigmaField}', using raw field name which is unlikely to yield good results`
  )

  return [sigmaField]
}

/**
 * Emit a JS expression that safely traverses a path in `data`.
 * Uses the tools.get() helper that is injected into every generated processor.
 */
function fieldExpr(path) {
  return `tools.get(data, ${JSON.stringify(path)})`
}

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

function hasWildcard(s) {
  return typeof s === 'string' && (s.includes('*') || s.includes('?'))
}

/**
 * Compile a single (field, modifiers, value) into a JS boolean expression.
 * `fExpr` is the already-generated expression that evaluates the field value.
 */
function compileSingleValue(fExpr, value, modifiers, report) {
  if (value === null) return `(${fExpr} === null || ${fExpr} === undefined)`

  for (const m of modifiers) {
    if (UNSUPPORTED_MODIFIERS.has(m)) {
      report.warn(
        `Modifier '${m}' is not supported, condition is unlikely to be evaluated correctly`
      )
    }
  }

  const primary = modifiers.find((m) => STRING_MODIFIERS.has(m) || NUMERIC_MODIFIERS.has(m))

  // Numeric comparisons
  if (NUMERIC_MODIFIERS.has(primary)) {
    const ops = { lt: '<', lte: '<=', gt: '>', gte: '>=' }
    return `(Number(${fExpr}) ${ops[primary]} ${JSON.stringify(value)})`
  }

  // Regex modifier — value IS the pattern, and may carry PCRE inline flags like (?i)
  if (primary === 're') {
    const inlineFlags = String(value).match(/^\(\?([a-z]+)\)/)
    const source = inlineFlags ? value.slice(inlineFlags[0].length) : value
    let flags = ''
    if (inlineFlags) {
      if (inlineFlags[1].includes('i')) flags += 'i'
      if (inlineFlags[1].includes('s')) flags += 's'
      if (inlineFlags[1].includes('m')) flags += 'm'
      // 'x' (verbose/extended) has no JS equivalent and is silently dropped
    }
    try {
      new RegExp(source, flags)
    } catch (err) {
      report.warn(`Invalid regex: ${value} | ${err.message}`)
    }
    return `(typeof ${fExpr} === 'string' && new RegExp(${JSON.stringify(source)}, ${JSON.stringify(flags)}).test(${fExpr}))`
  }

  // CIDR
  if (primary === 'cidr') {
    return `tools.matchCidr(${fExpr}, ${JSON.stringify(value)})`
  }

  // Windash — normalize \ and / before matching (also lowercases, so already case-insensitive)
  const applyWindash = modifiers.includes('windash')
  const normalize = applyWindash
    ? `String(${fExpr}).replace(/\\\\/g, '/').toLowerCase()`
    : `${fExpr}.toLowerCase()`
  const normValue = applyWindash
    ? String(value).replace(/\\/g, '/').toLowerCase()
    : String(value).toLowerCase()

  if (primary === 'contains') {
    if (hasWildcard(normValue)) {
      return `(typeof ${fExpr} === 'string' && new RegExp(${JSON.stringify(wildcardToRegexStr(normValue))}, 'i').test(${normalize}))`
    }
    return `(typeof ${fExpr} === 'string' && ${normalize}.includes(${JSON.stringify(normValue)}))`
  }

  if (primary === 'startswith') {
    if (hasWildcard(normValue)) {
      return `(typeof ${fExpr} === 'string' && new RegExp(${JSON.stringify(wildcardToRegexStr(normValue))}, 'i').test(${normalize}))`
    }
    return `(typeof ${fExpr} === 'string' && ${normalize}.startsWith(${JSON.stringify(normValue)}))`
  }

  if (primary === 'endswith') {
    if (hasWildcard(normValue)) {
      return `(typeof ${fExpr} === 'string' && new RegExp(${JSON.stringify(wildcardToRegexStr(normValue))}, 'i').test(${normalize}))`
    }
    return `(typeof ${fExpr} === 'string' && ${normalize}.endsWith(${JSON.stringify(normValue)}))`
  }

  // No string modifier — exact match or wildcard
  if (typeof value === 'string' && hasWildcard(value)) {
    return `(typeof ${fExpr} === 'string' && new RegExp(${JSON.stringify(wildcardToRegexStr(value))}, 'i').test(${fExpr}.toLowerCase()))`
  }

  if (typeof value === 'string') {
    return `(typeof ${fExpr} === 'string' && ${fExpr}.toLowerCase() === ${JSON.stringify(value.toLowerCase())})`
  }

  // Numbers and booleans: also allow string representation
  if (typeof value === 'number' || typeof value === 'boolean') {
    return `(${fExpr} == ${JSON.stringify(value)})`
  }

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
    report.warn('Null/undefined selection, treating as false')
    return 'false'
  }

  // List of maps => OR between each map
  if (Array.isArray(selectionObj)) {
    const exprs = selectionObj.map((item) => compileSelection(item, fieldMapping, report))
    if (exprs.length === 0) return 'false'
    if (exprs.length === 1) return exprs[0]
    return `(${exprs.join(' || ')})`
  }

  // Single map => AND across all field conditions
  const fieldExprs = Object.entries(selectionObj).map(([key, values]) =>
    compileFieldCondition(key, values, fieldMapping, report)
  )

  if (fieldExprs.length === 0) return 'true'
  if (fieldExprs.length === 1) return fieldExprs[0]
  return `(${fieldExprs.join(' && ')})`
}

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

/*
 * Tokenizer
 */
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

/**
 * A recursive-descent parser for indivudual conditions
 *
 * @params {string} conditionStr - The condition string
 * @return {object} ast - Either the ast, or an error if it failed
 */
function parseCondition(conditionStr, report) {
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
