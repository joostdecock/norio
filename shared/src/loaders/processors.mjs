import path from 'node:path'
import { createHash } from 'node:crypto'
import { readFile, mkdir, rm, writeFile } from '../fs.mjs'
import { globFilesFromRepo } from './git.mjs'
import { copyPreseedFile } from './seed.mjs'
import { Report } from './report.mjs'

export async function loadProcessorSeedData(settings, log, utils) {
  // We use this to report back
  const report = new Report(log)

  // Don't bother unless we have processors to load
  const globs = settings?.preseed?.processors
  if (!Array.isArray(globs) || globs.length < 1) return report.load()

  // Recreate folder to start with a clean slate
  const targetFolder = '/etc/morio/tap/processors/seeded'
  let ok = await rm(targetFolder, { force: true, recursive: true })
  if (!ok) {
    report.error(`Failed to remove folder ${targetFolder}`)
    return report.load()
  }
  ok = await mkdir(targetFolder)
  if (!ok) {
    report.error(`Failed to create folder ${targetFolder}`)
    return report.load()
  }

  /*
   * Now load seeded stream processors
   */
  for (const globEntry of globs) {
    const entry = globEntry.glob
    const root = globEntry.root
    if (entry && root && entry.slice(0, 4) === 'git:') {
      const [pattern, repo] = entry.slice(4).split('@')
      report.add('repos', repo)
      if (settings.preseed?.git?.[repo]) {
        const { files } = await globFilesFromRepo(pattern, repo, '/etc/morio/shared')
        // Step 1: Copy file in place
        for (const sourceFile of files.sort()) {
          const targetFile = findTargetFile(sourceFile)
          report.sadd('filepaths', { sourceFile, targetFile })
          if (targetFile && sourceFile.slice(-4) === '.mjs') {
            report.incr(`files`)
            report.incr(`repo_${repo}_files`)
            report.add('files', targetFile)
            const copy = await copyPreseedFile({ sourceFile, targetFile, targetFolder })
            if (!copy)
              report.warn(`Failed to seed stream processing file: ${targetFile} in ${targetFolder}`)
          }
        }
        // Step 2: Import and process
        for (const sourceFile of files.sort()) {
          const targetFile = findTargetFile(sourceFile, 'seeded')
          if (targetFile && sourceFile.slice(-4) === '.mjs') {
            if (path.basename(sourceFile) === 'index.mjs') {
              await loadStreamProcessorFile(sourceFile, targetFile, repo, settings, report)
            }
          }
        }
      }
    }
  }

  /*
   * If there were seeded Sigma rules, we may have compiled (some of)
   * them to stream processors. So let's load those too.
   */
  const sigmaBundle = `/etc/morio/tap/processors/sigma/index.mjs`
  const sigmaRules = await readFile(sigmaBundle)
  if (sigmaRules) {
    report.add('repos', 'sigma')
    report.incr(`files`)
    report.incr(`repo_sigma_files`)
    report.add('files', sigmaBundle)
    await loadStreamProcessorFile(sigmaBundle, 'sigma/index.mjs', 'sigma', settings, report)
  }

  // Write processors bundle to disk
  await writeProcessorsBundle(report, utils)

  return report.load()
}

export function findTargetFile(file, topFolder = false) {
  const parts = topFolder ? [topFolder].concat(file.split('/').slice(5)) : file.split('/').slice(5)

  // Reject any path component that would escape the target directory.
  // This prevents a malicious git repository from writing files outside
  // of the intended seeded-processors folder.
  if (parts.some((p) => p === '..' || p === '.')) return false

  return parts.join('/')
}

// Exported for unit tests only
async function loadStreamProcessorFile(sourceFile, targetFile, repo, settings, report) {
  /*
   * We import any 'index.mjs' file and check the default export for a 'settings' key
   */
  let load = false
  try {
    load = (await import(sourceFile))?.default || []
  } catch (err) {
    report.error(err, `Failed to import stream processor: ${sourceFile}`)
  }
  if (Array.isArray(load)) {
    // Multiple stream processors in one export
    for (const i in load) {
      report.incr(`processors`)
      const l = load[i]
      report.set(['repo', l.id], repo)
      if (
        l &&
        l.id &&
        typeof l.id === 'string' &&
        l.handler &&
        typeof l.handler === 'function' &&
        l.settings &&
        typeof l.settings === 'object'
      ) {
        report.set(['processors', l.id], l.settings)
        report.set(['imports', l.id], {
          file: targetFile,
          index: Number(i),
        })
        const ps = reduceStreamProcessorSettings(l.id, l.settings, settings, report)
        if (!ps.topics) report.warn(`No topics for ${l.id}: ${JSON.stringify(ps, null, 2)}`)
        report.set(
          ['settings', l.id],
          reduceStreamProcessorSettings(l.id, l.settings, settings, report)
        )
        report.incr(`repo_${repo}_valid`)
        report.incr(`valid`)
        report.add(`valid`, `${sourceFile}:${i}`)
      } else {
        report.incr(`repo_${repo}_invalid`)
        report.incr(`invalid`)
        report.add(`invalid`, `${sourceFile}:${i}`)
        report.warn(`Not a valid stream processor import (index ${i}): ${sourceFile}`)
      }
    }
  } else {
    report.incr(`processors`)
    // Single stream processor
    report.set(['repo', load.id], repo)
    if (
      load &&
      load.id &&
      typeof load.id === 'string' &&
      load.handler &&
      typeof load.handler === 'function' &&
      load.settings &&
      typeof load.settings === 'object'
    ) {
      report.set(['processors', load.id], load.settings)
      report.set(['imports', load.id], { file: targetFile })
      report.set(
        ['settings', load.id],
        reduceStreamProcessorSettings(load.id, load.settings, settings, report)
      )
      report.incr(`repo_${repo}_valid`)
      report.incr(`valid`)
      report.add(`valid`, sourceFile)
    } else {
      report.incr(`repo_${repo}_invalid`)
      report.incr(`invalid`)
      report.add(`invalid`, sourceFile)
      report.warn(`Not a valid stream processor import: ${sourceFile}`)
    }
  }

  // We mutated report. Simple return will do.
  return load
}

// Exported for unit tests only
export async function writeProcessorsBundle(report, utils) {
  // Folder will exist if sigma rules are loaded, but let's make sure
  const targetFolder = '/etc/morio/tap/processors'
  let ok = await mkdir(targetFolder)
  if (!ok) {
    report.error(`Failed to create folder ${targetFolder}`)
    return
  }

  // Write the processor bundle
  const bundle = await generateStreamProcessorBundle(report, utils)
  ok = await writeFile(`${targetFolder}/index.mjs`, bundle, report.log)
  if (!ok) report.error(`Failed to write file ${targetFolder}/index.mjs`)

  // Write the reduced settings bundle
  ok = await writeFile(
    `${targetFolder}/settings.mjs`,
    `export default ${JSON.stringify(report.get('settings', {}), null, 2)}`,
    report.log
  )
  if (!ok) report.error(`Failed to write file ${targetFolder}/settings.mjs`)

  return ok
}

// Exported for unit tests only
export function reduceStreamProcessorSettings(
  processorId,
  processorSettings,
  morioSettings = {},
  report
) {
  const reducedSettings = {}
  for (const [key, val] of Object.entries(processorSettings)) {
    // These fields take an array and should be used as such
    if (['topics', 'modules', 'datasets'].includes(key) && typeof val !== 'undefined') {
      reducedSettings[key] = morioSettings.tap?.settings?.[processorId]?.[key] ?? val
    }
    // These take a UI config object, with the default value stored in the `dflt` key
    else if (typeof val.dflt !== 'undefined') {
      reducedSettings[key] = morioSettings.tap?.settings?.[processorId]?.[key] ?? val.dflt
    } else if (typeof val === 'boolean') {
      reducedSettings[key] = morioSettings.tap?.settings?.[processorId]?.[key] ?? val
    } else report.warn(`Unable to reduce stream processor config for: ${processorId}`)
  }
  // Enable if it is not explicitly configured
  if (![true, false].includes(processorSettings.enabled)) {
    if (morioSettings.tap?.settings?.[processorId]?.enabled === false)
      reducedSettings.enabled = false
    else reducedSettings.enabled = true
  }

  return reducedSettings
}

// Exported for unit tests only
export function hash(string) {
  // This is a non-security use of a hash, so md5 is fine
  return createHash('md5').update(string).digest('hex')
}

// Exported for unit tests only
export function asTopicList(input) {
  if (typeof input === 'string') return [input]
  if (Array.isArray(input)) return input
  if (typeof input === 'object') return Object.values(input)

  return []
}

// Exported for unit tests only
export function asModuleList(input) {
  if (input && typeof input === 'string' && input !== '*') return [input]
  if (Array.isArray(input)) return input
  if (typeof input === 'object') return Object.values(input)

  return '*'
}

// Exported for unit tests only
export function asDatasetList(input) {
  if (!input) return false
  if (input && typeof input === 'string') return [input]
  if (Array.isArray(input)) return input
  if (typeof input === 'object') return Object.values(input)

  return false
}

// Exported for unit tests only
export async function generateStreamProcessorBundle(report, utils) {
  const topics = new Set()
  const lut = {} // look-up table
  const imports = {}
  const processors = {}

  let i = 0
  // msp = Morio Stream Processor
  for (const [id, MSP] of Object.entries(report.get('imports', {}))) {
    if (utils.getSettings(`services.tap.processors.${id}.disabled`, false) !== true) {
      i++
      const importId = hash(MSP.file)
      const mspTopics = asTopicList(
        report.get(['settings', id, 'topic'], report.get(['settings', id, 'topics'], []))
      )
      const mspModules = asModuleList(
        report.get(['settings', id, 'module'], report.get(['settings', id, 'modules'], []))
      )
      const mspDatasets = asDatasetList(
        report.get(['settings', id, 'dataset'], report.get(['settings', id, 'datasets'], '*'))
      )
      for (const topic of mspTopics) {
        topics.add(topic)
        if (mspModules.length > 0) {
          if (typeof lut[topic] === 'undefined') lut[topic] = {}
          for (const module of mspModules) {
            if (typeof lut[topic][module] === 'undefined') lut[topic][module] = {}
            if (mspDatasets) {
              for (const dataset of mspDatasets) {
                if (typeof lut[topic][module][dataset] === 'undefined')
                  lut[topic][module][dataset] = []
                lut[topic][module][dataset].push(id)
              }
            } else {
              if (typeof lut[topic][module]['*'] === 'undefined') lut[topic][module]['*'] = []
              lut[topic][module]['*'].push(id)
            }
          }
        } else {
          if (typeof lut[topic] === 'undefined') lut[topic] = {}
          if (typeof lut[topic]['*'] === 'undefined') lut[topic]['*'] = {}
          if (typeof lut[topic]['*']['*'] === 'undefined') lut[topic]['*']['*'] = []
          lut[topic]['*']['*'].push(id)
        }
      }
      if (typeof imports[importId] === 'undefined') {
        imports[importId] = { file: MSP.file, processors: [] }
      }
      imports[importId].processors.push(id)
      processors[id] = {
        importedAs: importId,
        topics: mspTopics,
        modules: mspModules,
        config: report.get(['settings', id], {}),
        id,
        i,
        ...MSP,
      }
      if (mspDatasets) processors[id].datasets = mspDatasets
    } else {
      report.incr(`disabled`)
      report.add(`disabled`, id)
    }
  }

  /*
   * Holds import code
   */
  const importCode = [
    '/* NOTE: This file is auto-generated by Morio */',
    `// Import stream processors settings`,
    `import processorsSettings from './settings.mjs'`,
    '// Import stream processors',
  ]

  /*
   * Generate export code for all processors
   */
  const exportCode = ['// Object holding all processor code', 'const code = {']
  for (const md5 of Object.keys(imports)) {
    importCode.push(`import _${md5} from './${imports[md5].file}'`)
    for (const id of imports[md5].processors) {
      // Export is an object describing the stream processor
      if (typeof processors[id].index === 'undefined') exportCode.push(`  "${id}":  _${md5},`)
      // Export is an array of objects describing stream processors
      else exportCode.push(`  "${id}":  _${md5}[${processors[id].index}],`)
    }
  }
  exportCode.push('}')

  /*
   * Generate code for the lookup table
   */
  const lutData = {}
  for (const topic of Object.keys(lut)) {
    if (typeof lutData[topic] === 'undefined') lutData[topic] = {}
    for (const module of Object.keys(lut[topic])) {
      if (typeof lutData[topic][module] === 'undefined') lutData[topic][module] = {}
      for (const [dataset, d] of Object.entries(lut[topic][module])) {
        if (typeof lutData[topic][module][dataset] === 'undefined')
          lutData[topic][module][dataset] = []
        lutData[topic][module][dataset].push(
          typeof d.index === 'undefined' ? `${d.importedAs}` : `${d.importedAs}[${d.index}]`
        )
      }
    }
  }
  const lutCode = [
    '// Export a lookup table holding stream processors per topic/module/dataset',
    'export const processors = {',
  ]
  for (const topic of Object.keys(lut)) {
    lutCode.push(`  ${topic}: {`)
    for (const module of Object.keys(lut[topic])) {
      lutCode.push(`    "${module}": {`)
      for (const [dataset, d] of Object.entries(lut[topic][module])) {
        const h = d.map((handler) => `        code["${handler}"]`)
        lutCode.push(`      "${dataset}": [`, h.join(',\n'), `      ],`)
      }
      lutCode.push('    },')
    }
    lutCode.push('  },')
  }
  lutCode.push('}')

  // Check code & apply automated formatting
  const bundle = [
    ...importCode,
    ...exportCode,
    ...lutCode,
    '// Export stream processors settings',
    `export const settings = processorsSettings`,
    '// Export a list of topics to subscribe to',
    `export const topics = ${JSON.stringify([...topics])}`,
    '',
  ].join('\n')

  return bundle
}
