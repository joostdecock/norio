import path from 'path'
import { isError } from '../utils.mjs'
import { hash } from '../crypto.mjs'
import { mkdir, readYamlFile, rm, writeFile } from '../fs.mjs'
import { globFilesFromRepo } from './git.mjs'
import { Report } from './report.mjs'
import { compileSigmaRule } from './sigma-compiler.mjs'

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
          report.error(`Failed to parse YAML file ${sourceFile}: ${err.message || err}`)
        )
        handler(data, sourceFile)
      }
    }
  }

  return
}
