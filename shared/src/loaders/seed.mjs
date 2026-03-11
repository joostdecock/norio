import fs from 'node:fs'
import { mkdir } from '../fs.mjs'
import { testUrl } from '../network.mjs'
import { cloneAsPojo, reverseString } from '../utils.mjs'
import { fromRepo, globDataFromRepo, loadGitRepo, loadPreseedFileFromRepo } from './git.mjs'
import { applyOverlays } from './overlays.mjs'
import { asJsonOrYaml } from './files.mjs'

export async function copyPreseedFile({ sourceFile, targetFile, targetFolder }, chownId = false) {
  try {
    await mkdir(targetFolder)
    if (chownId) await fs.promises.chown(targetFolder, chownId, chownId)
    await fs.promises.cp(sourceFile, `${targetFolder}/${targetFile}`)
    if (chownId) await fs.promises.chown(`${targetFolder}/${targetFile}`, chownId, chownId)
  } catch (err) {
    console.log(err)
    return false
  }

  return true
}

export function findPreseedTarget(file, root = false) {
  if (root === false) return file.split('/').slice(5).join('/')

  const start = reverseString(file).indexOf(`/${reverseString(root)}/`)
  if (start === -1) return false
  else return file.slice(-1 * start)
}

/**
 * Helper method to ensure preseeded content is available on disk
 *
 * @param {object} preseed - The preseed settings
 * @param {object} log - A logger instance
 * @param {string} gitroot - Folder in which to clone git repos
 * @return {object} config - The loaded config
 */
export async function ensurePreseededContent(preseed, log, gitroot = '/etc/morio/shared') {
  /*
   * If there's a git config, we need to fetch it
   */
  if (preseed?.git) {
    for (const [id, config] of Object.entries(preseed.git)) {
      await loadGitRepo(gitroot, id, config, log)
    }
  }
}

/**
 * Helper method to load a preseed base file
 *
 * @param {object} preseed - The preseed settings
 * @param {string} gitroot - Path to the root where git repos are stored
 * @return {object} settings - The loaded settings
 */
export async function loadPreseedBaseFile(preseed, gitroot, log) {
  if (typeof preseed === 'string') return await loadPreseedFileFromUrl(preseed, log)
  if (typeof preseed.url === 'string') return await loadPreseedFileFromUrl(preseed, log)
  if (typeof preseed.base === 'string') {
    if (preseed.git && fromRepo(preseed.base))
      return await loadPreseedFileFromRepo(preseed.base, preseed, gitroot, log)
    else return await loadPreseedFileFromUrl(preseed.base, log)
  }
  if (preseed.base?.url) {
    if (preseed.git && fromRepo(preseed.base))
      return await loadPreseedFileFromRepo(preseed.base.url, preseed, gitroot, log)
    else return await loadPreseedFileFromUrl(preseed.base, log)
  }

  return false
}

/**
 * Helper method to load a preseed file from a URL
 *
 * @param {object|string} config - The preseed config
 * @return {object} config - The loaded config
 */
export async function loadPreseedFileFromUrl(config, log) {
  const url = typeof config === 'string' ? config : config.url
  const result = await testUrl(url, {
    ignoreCertificate: config.verify_certificate === false ? false : true,
    timeout: 4500,
    returnAs: 'json',
    headers: config.headers ? config.headers : undefined,
  })

  log.debug(`Preseeding ${url}`)

  /*
   * Handle YAML or JSON
   */
  return typeof result === 'string' ? asJsonOrYaml(result, false) : result
}

/**
 * Helper method to load a preseed overlay
 *
 * @param {object|string} overlay - The preseed settings for this overlay
 * @param {object} preseed - The preseed settings
 * @param {string} gitroot - Path to the root where git repos are stored
 * @param {object} log - The logger object
 * @return {object} settings - The loaded settings
 */
export async function loadPreseedOverlay(overlay, preseed, gitroot, log) {
  if (typeof overlay === 'string') {
    if (fromRepo(overlay)) return await loadPreseedFileFromRepo(overlay, preseed, gitroot, log)
    return await loadPreseedFileFromUrl(overlay)
  }

  return false
}

/**
 * Helper method to load the preseed overlays
 *
 * @param {object} preseed - The preseed settings
 * @param {string} gitroot - Path to the root where git repos are stored
 * @param {object} log - A logger instance
 * @return {object} settings - The loaded settings
 */
export async function loadPreseedOverlays(preseed, gitroot, log) {
  const overlays = []

  if (!preseed?.overlays) return overlays

  /*
   * Handle string
   */
  if (typeof preseed.overlays === 'string') {
    /*
     * Could still be a glob for a local git repo
     */
    if (fromRepo(preseed.overlays)) {
      const repos = Object.keys(preseed.git || {})
      // FIXME
      let repo = false
      if (!repo) repo = repos[0]
      if (!preseed?.git[repo]) {
        log.warn(`Cannot find repo to glob from: ${preseed.overlays}`)
        return false
      }
      const found = await globDataFromRepo(preseed.overlays.slice(4).split('@')[0], repo, gitroot)
      for (const overlay of found) {
        if (overlay) overlays.push(overlay)
      }
    } else {
      const overlay = await loadPreseedOverlay(preseed.overlays, preseed, gitroot, log)
      if (overlay) overlays.push(overlay)
    }
  } else if (Array.isArray(preseed.overlays)) {
    /*
     * If overlays holds an array, that array can still hold a glob pattern.
     * Rather than duplicate the logic, we call this function recursively to
     * handle each array entry individually. To make that work, we just need
     * to adapt the preseed object a bit.
     * Note that this also means we support nested arrays
     * although we don't tend to advocate for it. But it's possible.
     */
    for (const config of preseed.overlays) {
      const sublays = await loadPreseedOverlays({ ...preseed, overlays: config }, gitroot, log)
      if (sublays) overlays.push(...sublays)
    }
  }

  return overlays
}

/**
 * Helper method to load preseeded settings
 *
 * @param {object} preseed - The preseed settings
 * @param {object} currentSettings - The full settings
 * @param {object} log - A logger instance
 * @param {string} gitroot - Folder in which to clone git repos
 * @return {object} config - The loaded config
 */
export async function loadPreseededSettings(
  preseed = false,
  currentSettings = false,
  log,
  gitroot = '/etc/morio/shared'
) {
  if (!preseed) return currentSettings

  /*
   * If there's a git config, we need to handle that first
   */
  await ensurePreseededContent(preseed, log, gitroot)

  /*
   * Attempt to load the preseed base file (if there is one)
   * Else, start from the current settings
   */
  const settings = preseed.base
    ? await loadPreseedBaseFile(preseed, gitroot, log)
    : cloneAsPojo(currentSettings)
  if (!settings) {
    log.warn(
      preseed.base ? `Failed to load preseed base file` : `Failed to construct initial settings`
    )
    return false
  } else if (preseed.base) log.debug(`Loaded preseed base file`)

  /*
   * Load any preseed overlays
   */
  const overlays = await loadPreseedOverlays(preseed, gitroot, log)

  /*
   * Now merge overlays into base settings and return
   */
  return applyOverlays(settings, overlays, log)
}
