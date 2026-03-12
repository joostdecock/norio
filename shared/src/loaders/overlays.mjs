import { get, set } from '../utils.mjs'
import unset from 'lodash/unset.js'
import merge from 'lodash/merge.js'
import { readDirectory, readJsonFile, readYamlFile } from '../fs.mjs'

export function applyOverlays(settings, overlays, log) {
  const count = overlays.length
  let i = 0
  for (const overlay of overlays) {
    i++
    log.debug(`Applying overlay ${i}/${count}`)
    settings = applyOverlay(settings, overlay)
  }

  return settings
}

/*
 * Find overlays on disk
 */
async function getSettingsOverlayFiles() {
  const overlayFiles = {
    // Find JSON files
    json: ((await readDirectory(`/etc/morio/overlays.d`)) || [])
      .filter((file) => new RegExp(`[a-z._-]+.json`).test(file))
      .sort(),
    // Find YAML files
    yaml: ((await readDirectory(`/etc/morio/overlays.d`)) || [])
      .filter((file) => new RegExp(`[a-z._-]+.yaml`).test(file))
      .sort(),
  }

  return overlayFiles
}

export async function applyOverlayFiles(settings, log) {
  const files = await getSettingsOverlayFiles()

  // JSON first
  for (const file of files.json || []) {
    const overlay = await readJsonFile(`/etc/morio/overlays.d/${file}`, (err) => log.warn(err))
    if (overlay) {
      log.debug(`Applying disk-based settings overlay: ${file}`)
      settings = applyOverlay(settings, overlay)
    } else log.debug(`Failed to load disk-based settings overlay: ${file}`)
  }
  // Then YAML
  for (const file of files.yaml || []) {
    const overlay = await readYamlFile(`/etc/morio/overlays.d/${file}`, (err) => log.warn(err))
    if (overlay) {
      log.debug(`Applying disk-based settings overlay: ${file}`)
      settings = applyOverlay(settings, overlay)
    } else log.debug(`Failed to load disk-based settings overlay: ${file}`)
  }

  return settings
}

/*
 * This function applies an overlay to the settings and returns them
 *
 * Overlays can contain 6 different keys, which are used to mutate the config.
 * They are:
 * - merge: Soft-set a key in the settings object
 * - ensure: Soft-add an element to an array in the settings object
 * - push: Hard-add an element to an array in the settings object
 * - drop: Hard-remove an element from an array in the settings object
 * - set: Hard-set a key in the settings object
 * - unset: Hard-unset a key in the settings object
 *
 * So we have 3 methods: soft-add, hard-add, and (hard-)remove
 * and this both for objects and arrays.
 *
 * @param {object} settings - The settings object to mutate
 * @param {object} overlay - The overlay to apply
 * @return {object} settings - The mutated settings
 */
function applyOverlay(settings, overlay = {}) {
  // Merge goes first, this is the soft add for methods
  if (overlay.merge) {
    const todo = Array.isArray(overlay.merge) ? [...overlay.merge] : [overlay.merge]
    for (const item of todo) {
      settings = merge({}, item, settings)
    }
  }
  // Then we have the soft array method
  if (overlay.ensure) {
    for (const [path, val] of Object.entries(overlay.ensure)) {
      const current = get(settings, path, [])
      if (!current.includes(val)) set(settings, path, [...current, val])
    }
  }
  // Then the hard array method to add
  if (overlay.push) {
    for (const [path, val] of Object.entries(overlay.ensure)) {
      const current = get(settings, path, [])
      set(settings, path, [...current, val])
    }
  }
  // Then the hard array method to remove
  if (overlay.drop) {
    for (const [path, val] of Object.entries(overlay.ensure)) {
      const current = get(settings, path, false)
      if (Array.isArray(current) && current.includes(val)) {
        set(
          settings,
          path,
          current.filter((item) => item !== val)
        )
      }
    }
  }
  // Set goes second to last, hard method to add
  if (overlay.set) {
    for (const [path, value] of Object.entries(overlay.set)) {
      set(settings, path, value)
    }
  }
  // Unset goes last, hard method to remove
  if (overlay.unset) {
    for (const [path, value] of Object.entries(overlay.unset)) {
      unset(settings, path, value)
    }
  }

  return settings
}
