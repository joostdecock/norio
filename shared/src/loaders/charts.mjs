import { hashName } from '../utils.mjs'
import { mkdir, rm, writeFile } from '../fs.mjs'
import { globFilesFromRepo } from './git.mjs'
import { Report } from './report.mjs'

export async function loadChartSeedData(settings, log) {
  // We use this to report back
  const report = new Report(log)

  // Don't bother unless we have charts to load
  const globs = settings?.preseed?.charts
  if (!Array.isArray(globs) || globs.length < 1) {
    report.set('disabled', true)
    report.info('No data visualisation sources configured')
    return report.load()
  }

  // Recreate folder to start with a clean slate
  const targetFolder = '/morio/ui/public/charts'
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

  // Now load data visualisations
  for (const globEntry of globs) {
    const entry = globEntry.glob
    const root = globEntry.root
    if (entry && root && entry.slice(0, 4) === 'git:') {
      const [pattern, repo] = entry.slice(4).split('@')
      report.add('repos', repo)
      if (settings.preseed?.git?.[repo]) {
        const { files } = await globFilesFromRepo(pattern, repo, '/etc/morio/shared')
        // For now, we only support metrics
        const metrics = {}
        for (const sourceFile of files.sort()) {
          const relFile = sourceFile.slice(`/etc/morio/shared/${hashName(repo)}/`.length)
          const [file = false, type = false] = relFile.split('/').reverse()
          if (file.slice(-4) === '.mjs' && type === 'metrics') {
            report.incr(`files`)
            report.incr(`repo_${repo}_files`)
            report.add('files', relFile)
            const module = file.slice(0, -4)
            try {
              // Import file dynamically
              const esm = await import(sourceFile)
              if (esm && typeof esm.default === 'object') {
                if (typeof metrics[module] === 'undefined') {
                  metrics[module] = esm.default
                  report.incr('modules')
                } else {
                  metrics[module] = { ...metrics[module], ...esm.default }
                }
              }
            } catch (err) {
              report.error(`Failed to load chart transformer: ${sourceFile}. ${err}`)
            }
          }
        }
        // Make it serializable
        const js = {}
        for (const [module, metricsets] of Object.entries(metrics)) {
          for (const [metricset, method] of Object.entries(metricsets)) {
            report.incr('metricsets')
            if (typeof js[module] === 'undefined') js[module] = {}
            if (typeof method === 'function') js[module][metricset] = method.toString()
          }
        }
        // Write to disk
        if (Object.keys(js).length > 0) {
          await writeFile(`${targetFolder}/metrics.mjs`, convertToChartFile(js), log, '00775')
        }
      }
    }
  }

  return report.load()
}

// Exported for unit tests only
export function convertToChartFile(code) {
  let output = `window.morio = window.morio || {}
window.morio.charts = window.morio.charts || {}
window.morio.charts.metrics = {`
  for (const [module, metricsets] of Object.entries(code)) {
    output += `\n  "${module}": {`
    for (const [metricset, method] of Object.entries(metricsets)) {
      output += `\n    "${metricset}": ${method.split('\n').join('\n  ')},`
    }
    output += '\n  },'
  }
  output += '\n}'

  return output
}
