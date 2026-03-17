import fs from 'node:fs'
import { mkdir } from '../fs.mjs'
import { loadGitRepo } from './git.mjs'

export async function copyPreseedFile({ sourceFile, targetFile, targetFolder }, chownId = false) {
  try {
    await mkdir(targetFolder)
    if (chownId) await fs.promises.chown(targetFolder, chownId, chownId)
    await fs.promises.cp(sourceFile, `${targetFolder}/${targetFile}`)
    if (chownId) await fs.promises.chown(`${targetFolder}/${targetFile}`, chownId, chownId)
  } catch (err) {
    console.error(`copyPreseedFile failed: ${err.message}`, { sourceFile, targetFile })
    return false
  }

  return true
}

/**
 * Helper method to ensure preseeded content is available on disk
 *
 * @param {object} preseed - The preseed settings
 * @param {object} log - A logger instance
 * @param {string} gitroot - Folder in which to clone git repos
 * @return {void}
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
