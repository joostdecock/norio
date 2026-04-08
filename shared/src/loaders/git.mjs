import path from 'node:path'
import { simpleGit } from 'simple-git'
import { hashName } from '../utils.mjs'
import { globDir, mkdir, readFile, rm } from '../fs.mjs'
import { asJsonOrYaml } from './files.mjs'

/**
 * Changed the file root based
 */
export function rehomeRepoPath({ gitroot, repo, sourceFile, root, report }) {
  // Make sure that root is a folder starting and ending with /
  if (root === '') root = '/'
  if (root.length > 1 && root[0] !== '/') root = `/${root}`
  if (root.length > 1 && root.slice(-1) !== '/') root = `${root}/`
  const lead = `${gitroot}/${hashName(repo)}${root}`

  const dir = path.dirname(sourceFile)
  if (dir.length > lead.length) return dir.slice(lead.length)

  // This is almost certainly a problem, so add an error to the report
  report.error(`Failed to rehome repo path for sourceFile '${sourceFile}' in repo '${repo}'. The dirname '${dir}' does not contain lead '${lead}'`)

  return false
}

/**
 * Determines whether a file should be read from a local git repo
 *
 * @param {string} url - The configured 'url' (not a real url)
 * @param {bool} result - True if it starts with 'git:'
 */
export function fromRepo(url) {
  return url.slice(0, 4) === 'git:'
}

/**
 * Loads a glob pattern of files from a repo as data
 * (parses it as JSON or YAML)
 *
 * @param {string} pattern - The glob pattern
 * @param {string} repo - The repo ID (key in the preseed.git object)
 * @param {string} gitroot - Folder holding the cloned git repos
 * @param {array} found - Found files
 */
export async function globDataFromRepo(pattern, repo, gitroot) {
  const found = await globDir(`${gitroot}/${hashName(repo)}`, pattern)

  const data = []
  for (const file of found) {
    const content = await readFile(file)
    data.push(asJsonOrYaml(content))
  }

  return data
}

/**
 * Loads a glob pattern over files from a repo
 *
 * @param {string} pattern - The glob pattern
 * @param {string} repo - The repo ID (key in the preseed.git object)
 * @param {string} gitroot - Folder holding the cloned git repos
 * @param {array} found - Found files
 */
export async function globFilesFromRepo(pattern, repo, gitroot) {
  const base = `${gitroot}/${hashName(repo)}`
  const files = await globDir(`${gitroot}/${hashName(repo)}`, pattern)

  return {
    base,
    files,
  }
}

/**
 * Helper method to clone a git repository
 *
 * @param {string} gitroot - Folder in which to place the subfolder holding the repo
 * @param {string} id - id of this git repo in the preseed settings
 * @param {object} config - git preseed config
 * @param {object} log - Logger object
 */
export async function loadGitRepo(gitroot, id, config, log) {
  const git = simpleGit({ baseDir: gitroot })
  const folder = hashName(id)
  const dir = `${gitroot}/${folder}`
  let url

  if (config.url.slice(0, 7) === 'http://' && config.user && config.token) {
    // URL-encode credentials so that special characters (@ : /) don't break the URL
    url = `http://${encodeURIComponent(config.user)}:${encodeURIComponent(config.token)}@${config.url.slice(7)}`
  } else if (config.url.slice(0, 8) === 'https://' && config.user && config.token) {
    url = `https://${encodeURIComponent(config.user)}:${encodeURIComponent(config.token)}@${config.url.slice(8)}`
  } else url = config.url

  /*
   * Ensure target folder exists and is empty
   */
  try {
    await rm(dir, { recursive: true, force: true }) // Do not mutate, just rm and re-clone
    await mkdir(dir, console.log)
  } catch (err) {
    log.warn(err, `Unable to create folder for git: ${dir}`)
    return false
  }

  /*
   * Now clone the repo
   */
  try {
    const cloneOptions = ['--depth=1', '--recurse-submodules', '--shallow-submodules']
    if (config.ref) cloneOptions.push(`--branch=${config.ref}`)
    await git.clone(url, dir, cloneOptions)
  } catch (err) {
    log.warn(err, `Unable to clone git repo ${config.id}: ${config.url}`)
    return false
  }

  return true
}

/**
 * Helper method to load a preseed file from a (local) git repo
 *
 * @param {object} config - The preseed file config
 * @param {object} preseed - The preseed settings
 * @param {string} gitroot - Path to the root where git repos are stored
 * @return {object} settings - The loaded settings
 */
export async function loadPreseedFileFromRepo(config, preseed, gitroot, log) {
  const chunks = config.slice(4).split('@')
  const repo = chunks[1] ? chunks[1] : Object.keys(preseed.git)[0]
  const content = await readFileFromRepo(repo, chunks[0], gitroot)

  if (content) log.debug(`Preseeded ${config}`)
  else log.warn(`Failed to preseed ${config}`)

  return content ? asJsonOrYaml(content) : false
}

/**
 * Helper method to read a file from a local git repo
 *
 * @param {string} id - The key in the preseed.git object
 * @param {string} path - The (path to the) file to read
 * @param {gitroot} gitroot - Folder under which git repos reside
 * @return {string} content - The file contents
 */
export async function readFileFromRepo(id, path, gitroot) {
  return await readFile(`${gitroot}/${hashName(id)}/${path}`)
}
