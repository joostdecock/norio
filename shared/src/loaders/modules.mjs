import path from 'node:path'
import mustache from 'mustache'
import yaml from 'js-yaml'
import { Report } from './report.mjs'
import { asScalarOrJson } from '../utils.mjs'
import { readFile } from '../fs.mjs'
import { globFilesFromRepo, rehomeRepoPath } from './git.mjs'

export async function loadModuleSeedData(settings, log, utils) {
  // We use this to report back
  const report = new Report(log)

  // Don't bother unless we have modules to load
  const globs = settings?.preseed?.modules
  if (!Array.isArray(globs) || globs.length < 1) {
    report.set('disabled', true)
    report.info('No modules sources configured')
    return report.load()
  }

  /*
   * As we iterate over the client modules and files,
   * these variables will be populated. We will then
   * use them to update the database with the client modules and files.
   */
  const modules = {}
  const moduleFiles = {}
  const gitroot = '/etc/morio/shared'
  /*
   * Now load client modules
   */
  for (const globEntry of globs) {
    const entry = globEntry.glob
    const root = globEntry.root
    if (entry && root && entry.slice(0, 4) === 'git:') {
      const [pattern, repo] = entry.slice(4).split('@')
      report.add('repos', repo)
      if (settings.preseed?.git?.[repo]) {
        const { files } = await globFilesFromRepo(pattern, repo, gitroot)
        for (const sourceFile of files) {
          report.incr('files')
          report.incr(`repo_${repo}_files`)
          report.add('files', sourceFile)
          if (sourceFile.slice(-4) === '.yml' || sourceFile.slice(-6) === '.rules') {
            /*
             * Update modules and moduleFiles objects
             */
            if (sourceFile.slice(-4) === '.yml') {
              const module = path.basename(sourceFile).slice(0, -4)
              report.add('modules', module)
              if (typeof modules[module] === 'undefined') {
                const repos = {}
                repos[repo] = pattern
                modules[module] = { module, repos, info: [], vars: {} }
                report.incr('modules')
                report.incr(`repo_${repo}_modules`)
              } else if (typeof modules[module].repos[repo] === 'undefined') {
                modules[module].repos[repo] = pattern
              }
              const raw = await readFile(sourceFile)
              const folder = rehomeRepoPath({ gitroot, repo, sourceFile, root })
              if (folder) {
                moduleFiles[sourceFile] = {
                  mod: module,
                  folder: rehomeRepoPath({ gitroot, repo, sourceFile, root }),
                  file: path.basename(sourceFile),
                  content: raw,
                  source: repo,
                }
                const data = await loadMorioDataFromModule(raw, report, sourceFile)
                if (data) {
                  modules[module].info = [...modules[module].info, data.info]
                  modules[module].vars = { ...modules[module].vars, ...data.vars }
                }
              }
              else report.warn(`Skipped module file '${sourceFile}' because rehoming it failed`)
            }
          }
        }
      }
    }
  }
  // No need to await this
  storeModules(modules, report, utils)
  storeModuleFiles(moduleFiles, report, utils)

  return report.load()
}

// Exported for unit tests only
export async function storeModules(modules, report, utils) {
  /*
   * We completely remove all modules and recreate them
   * because only through preseeding can modules be loaded
   */
  const queries = [`DELETE FROM inventory_mods where 1`]
  for (const module in modules) {
    queries.push([
      `INSERT INTO inventory_mods (mod, data) VALUES(:module, :data)`,
      { module, data: JSON.stringify(modules[module]) },
    ])
    for (const [key, val] of Object.entries(modules[module].vars || {})) {
      report.add('modvars', key)
      report.incr('modvars')
      queries.push([
        `INSERT INTO inventory_modvars (id, val, info, mod)
        VALUES(:id, :val, :info, :mod)
        ON CONFLICT(id) DO UPDATE SET val=:val, info=:info, mod=:mod`,
        { id: key, val: asScalarOrJson(val.dflt), info: val.info, mod: module },
      ])
    }
  }
  if (queries.length > 0) {
    let i = 0
    for (const query of queries) {
      const result = Array.isArray(query)
        ? await utils.db.write(query[0], query[1])
        : await utils.db.write(query)
      if (result[0] === 200 && result[1].results && result[1].results?.[0]?.rows_affected > 0) {
        if (i > 0) report.incr('modvars_loaded')
      } else {
        report.incr('modvars_failed')
        report.sadd('modvars_failed', query)
        if (Array.isArray(query))
          report.error(
            `Failed to run module query: ${query[0]} | ${JSON.stringify(query[1], null, 2)}`
          )
        else report.error(`Failed to run module query: ${query}`)
      }
      i++
    }
  }
}

// Exported for unit tests only
export async function storeModuleFiles(files, report, utils) {
  /*
   * We completely remove all module files and recreate them
   * because only through preseeding can module files be loaded
   */
  const queries = [`DELETE FROM inventory_modfiles where 1`]
  for (const file of Object.values(files)) {
    report.incr('modfiles')
    queries.push([
      `INSERT INTO inventory_modfiles (mod, folder, file, content, source)
      VALUES(:mod, :folder, :file, :content, :source)`,
      file,
    ])
  }
  if (queries.length > 0) {
    let i = 0
    for (const query of queries) {
      const result = Array.isArray(query)
        ? await utils.db.write(query[0], query[1])
        : await utils.db.write(query)
      if (
        result[0] === 200 &&
        result[1].results?.[0] &&
        result[1].results?.[0]?.rows_affected > 0
      ) {
        if (i > 0) report.incr('modfiles_loaded')
      } else {
        report.incr('modfiles_failed')
        report.sadd('modfiles_failed', query)
        if (Array.isArray(query))
          report.error(
            `Failed to run module file query: ${query[0]} | ${JSON.stringify(query[1], null, 2)}`
          )
        else report.error(`Failed to run module file query: ${query}`)
      }
      i++
    }
  }
}

// Exported for unit tests only
export async function loadMorioDataFromModule(raw, report, sourceFile) {
  const rendered = mustache.render(raw, {}, {}, { tags: ['{|', '|}'] })
  let yml = false
  try {
    yml = yaml.load(rendered)
    if (!yml) {
      /*
       * Might be a noop placeholder file, but let's make sure
       * If it is, it should only have empty lines or comments (start with #)
       */
      if (
        rendered.split('\n').filter((line) => line.trim().length === 0 || line.trim()[0] === '#')
          .lenght > 0
      )
        report.warn(`Failed to parse Moriodata as YAML in ${sourceFile}`)

      return false
    }
  } catch (err) {
    // This is probably a noop placeholder file
    return false
  }

  for (const entry of yml) {
    if (entry.moriodata) return entry.moriodata
  }

  return false
}
