// Required for config file management
import { readFile, readJsonFile, readDirectory, writeJsonFile } from '#shared/fs'
import { applyOverlayFiles } from '#shared/loaders'
// Avoid objects pointing to the same memory
import { cloneAsPojo } from '#shared/utils'
// Required to generated X.509 certificates
import { encryptionMethods, hash } from '#shared/crypto'
// Used for templating the settings
import mustache from 'mustache'
// Default hooks & netork handler
import { ensureMorioService } from './index.mjs'
// Cluster code
import { ensureMorioCluster } from '#lib/cluster'
// log & utils
import { log, utils } from '../utils.mjs'
// UUID
import { uuid } from '#shared/crypto'
// Traefic config
import { ensureTraefikDynamicConfiguration } from './proxy.mjs'
// Load core config
import { resolveServiceConfiguration } from '#config'
// Docker
import { forceUpdateRunningServicesState } from '../docker.mjs'
// DB & KV clients
import { createDbClient } from '#shared/db'
import { createKvClient } from '#shared/kv'

const STATE_FILE = '/etc/morio/morio.state.json'

async function readStateFile() {
  return (await readJsonFile(STATE_FILE)) || {}
}

export async function writeStateFile(patch) {
  const current = await readStateFile()
  return await writeJsonFile(STATE_FILE, { ...current, ...patch })
}

/*
 * This service object holds the service name,
 * and a hooks property with the various lifecycle hook methods
 */
export const service = {
  name: 'core',
  hooks: {
    /*
     * Lifecycle hook to determine the service status
     */
    status: () => {
      /*
       * If core was not ok, this code would not get called
       * So the status is 0 in any case. The only thing to
       * check is whether we are leading the custer and if so
       * update the consolidated state.
       */
      if (utils.isLeading()) {
        log.todo('Implement cluster state consolidation')
        //if (utils.isDistributed()) {
        //  // Do cluster stuff
        //}
      }
      utils.setServiceStatus('core', 0)

      return true
    },
    /*
     * Lifecycle hook to determine whether the container is wanted
     * The core service is _always_ wanted.
     */
    wanted: () => true,
    /*
     * This runs only when core is cold-started.
     *
     * @params {object} hookParams - Props to pass info to the hook
     * @params {object} hookParams.initialSetup - True if this is the initial setup
     * @params {object} hookParams.coldStart - True if this is a cold start
     */
    beforeall: async (hookParams) => {
      /*
       * Dump presets for debugging
       */
      for (const [key, val] of Object.entries(utils.getPresets()))
        log.trace(`Preset ${key} = ${val}`)

      /*
       * Load existing settings, node info and serial from disk
       * This will also populate utils with the encryption methods
       */
      const { settings, node, serial } = await loadSettingsFromDisk()

      /*
       * If serial is false, no on-disk settings exist and we
       * are running in ephemeral mode.
       */
      if (!serial) {
        log.info('Morio is running in ephemeral mode')
        utils.setEphemeral(true)
        utils.setEphemeralUuid(uuid())
        utils.setSettingsSerial(false)
        utils.setNodeSerial(0)
        utils.setNode(false)

        /*
         * Configure the proxy for core access
         * We do this here because it happens in the restart lifecycle hook
         * but core is never restarted
         */
        ensureTraefikDynamicConfiguration(resolveServiceConfiguration('core', { utils }))

        /*
         * Even though we are in ephemeral mode, we may have a subca file on disk
         * which means that we are potentially waiting for a signed CSR.
         */
        const { subca, subcaSerial } = await loadSubcaFromDisk()
        if (subca && subcaSerial) {
          utils.setSubcaCsr(subca.csr)
          utils.setSubcaSerial(subcaSerial)
        } else await ensureMorioCluster(hookParams)

        /*
         * If we are in regular ephemeral mode, this may very well be the first cold boot.
         * As such, we need to ensure the docker network exists, and attach to it.
         */

        /*
         * Return here for ephemeral mode
         */
        return true
      }

      /*
       * If we reach this point, a serial exists, and we are not in ephemeral mode
       * Save data from disk in memory
       */
      utils.setEphemeral(false)
      utils.setNode({ ...node, settings: Number(serial) })
      // TODO: do we need this next line?
      utils.setClusterNode(node.uuid, { ...node, settings: Number(serial) })
      utils.setSanitizedSettings(cloneAsPojo(settings))

      /*
       * Log some info, for debugging
       */
      log.debug(`Found settings with serial ${serial}`)
      for (const [flagName, flagValue] of Object.entries(settings.tokens?.flags || {})) {
        if (flagValue) log.info(`Feature flag enabled: ${flagName}`)
      }

      /*
       * Also load and unseal key data
       */
      const keysData = await loadKeysFromDisk()
      if (keysData.serial) {
        log.debug(`Found keys with serial ${keysData.serial}`)
        const keys = unsealKeyData(keysData.keys)
        utils.setKeys(keys)
      } else log.error(`Unable to load keys. This is unexpected.`)

      /*
       * Keep a fully templated version of the on-disk settings in memory
       * (this includes decrypted secrets)
       * However, the templateSettings method will call utils.unwrapSecret
       * which, if Hashicorp Vault is used, will grab the FQDN from settings
       * to use as issuer in the JSON web token. But at this point, the
       * settings are not available yet. So we make them available, even
       * if they are not templated, and then template them, and overwrite.
       */
      utils.setSettings(settings)
      const templatedSettings = await templateSettings(settings)
      utils.setSettings(templatedSettings)

      /*
       * Configure the proxy for core access
       * We do this here because it happens in the restart lifecycle hook
       * but core is never restarted
       */
      ensureTraefikDynamicConfiguration(resolveServiceConfiguration('core', { utils }))

      /*
       * We need a CA before we can do anything fancy
       * This caused the CA service to restart on each reload because we do
       * not yet have the state of running services at this point.
       */
      await forceUpdateRunningServicesState()
      await ensureMorioService('ca')

      /*
       * We need a database client, but we can only instantiate it after
       * we have loaded the settings and CA so we do this here.
       */
      utils.db = await createDbClient(utils, log)
      utils.kv = createKvClient(utils, log)

      /*
       * Morio always runs as a cluster, because even a stand-alone
       * node can have flanking nodes for which we require inter-node
       * communication.
       * So we always run a cluster, even if it's a 1-node cluster.
       * Also, don't wait
       */
      await ensureMorioCluster(hookParams)

      return utils.isCoreReady()
    },
  },
}

/*
 * Read the settings serial from the state file
 */
async function getSettingsSerial(updateState = true) {
  const state = await readStateFile()
  const serial = state.settings_serial || false
  if (updateState) utils.setSettingsSerial(serial)
  return serial
}

/*
 * Read the keys serial from the state file
 */
async function getKeysSerial(updateState = true) {
  const state = await readStateFile()
  const serial = state.keys_serial || false
  if (updateState) utils.setKeysSerial(serial)
  return serial
}

/*
 * Find the most recent subca serial file that exists on disk.
 * Subca files retain timestamp-based naming since multiple pending CSRs can coexist.
 */
async function getSubcaSerial() {
  const serial = ((await readDirectory('/etc/morio')) || [])
    .filter((file) => /^subca\.[0-9]+\.json$/.test(file))
    .map((file) => Number(file.split('.')[1]))
    .sort((a, b) => a - b)
    .pop()
  return serial || false
}

/*
 * One-time migration from legacy timestamped filenames (settings.N.json, keys.N.json)
 * to the canonical fixed filenames (settings.json, keys.json) introduced in this version.
 * Safe to call on every boot — exits immediately once settings.json exists.
 */
async function migrateSettingsFilesIfNeeded() {
  const alreadyMigrated = await readJsonFile('/etc/morio/settings.json')
  if (alreadyMigrated) return

  const allFiles = (await readDirectory('/etc/morio')) || []

  const oldSettingsSerial = allFiles
    .filter((f) => /^settings\.[0-9]+\.json$/.test(f))
    .map((f) => Number(f.split('.')[1]))
    .sort((a, b) => a - b)
    .pop()

  if (!oldSettingsSerial) return // Fresh install, nothing to migrate

  log.info(`Migrating settings.${oldSettingsSerial}.json → settings.json`)
  const oldSettings = await readJsonFile(`/etc/morio/settings.${oldSettingsSerial}.json`)
  if (oldSettings) await writeJsonFile('/etc/morio/settings.json', oldSettings)

  const oldKeysSerial = allFiles
    .filter((f) => /^keys\.[0-9]+\.json$/.test(f))
    .map((f) => Number(f.split('.')[1]))
    .sort((a, b) => a - b)
    .pop()

  if (oldKeysSerial) {
    log.info(`Migrating keys.${oldKeysSerial}.json → keys.json`)
    const oldKeys = await readJsonFile(`/etc/morio/keys.${oldKeysSerial}.json`)
    if (oldKeys) await writeJsonFile('/etc/morio/keys.json', oldKeys, log, 0o600)
  }

  /*
   * Pre-compute the hash so the first load after migration does not trigger a
   * spurious serial bump (the hash check in loadSettingsFromDisk needs a baseline).
   */
  if (oldSettings) {
    const resolved = await applyOverlayFiles(cloneAsPojo(oldSettings), log)
    const settingsHash = hash(JSON.stringify(resolved))
    await writeStateFile({
      settings_serial: oldSettingsSerial,
      settings_hash: settingsHash,
      ...(oldKeysSerial ? { keys_serial: oldKeysSerial } : {}),
    })
  }

  log.info('Migration to new settings format complete. Legacy timestamped files can be removed manually.')
}

/**
 * Loads the Morio settings from disk.
 *
 * Uses fixed filenames (settings.json, keys.json) with serials tracked in
 * morio.state.json. If the settings file content has changed since the last
 * recorded hash (e.g. dropped via infrastructure-as-code), a new serial is
 * automatically assigned so the cluster can detect the update.
 */
async function loadSettingsFromDisk(updateState = true) {
  /*
   * One-time migration from legacy timestamped filenames on first boot after upgrade.
   */
  await migrateSettingsFilesIfNeeded()

  /*
   * Node data is created even in ephemeral mode
   */
  const node = await readJsonFile('/etc/morio/node.json')

  /*
   * Read from the canonical fixed-name settings file
   */
  const rawSettings = await readJsonFile('/etc/morio/settings.json')

  /*
   * No settings file → ephemeral mode
   */
  if (!rawSettings) {
    /*
     * Distinguish "file missing" (ephemeral) from "file invalid" (fatal).
     */
    const raw = await readFile('/etc/morio/settings.json')
    if (raw) {
      try {
        JSON.parse(raw)
      } catch (err) {
        log.fatal(err, 'Unable to load settings from disk. Please ensure they are valid JSON.')
      }
      throw 'Unable to load settings. Cannot continue.'
    }
    if (updateState) utils.setSettingsSerial(false)
    return { settings: {}, node, serial: false }
  }

  /*
   * Apply overlays — the return value must be captured (bug fix: was discarded).
   * The resolved object is post-overlay, pre-decryption: the correct hash input.
   */
  const settings = await applyOverlayFiles(rawSettings, log)

  /*
   * Hash the fully-resolved settings to detect external changes
   * (e.g. a new settings.json or overlay file deployed via Ansible/Chef).
   */
  const currentHash = hash(JSON.stringify(settings))
  const state = await readStateFile()
  let serial = state.settings_serial

  if (!serial || currentHash !== state.settings_hash) {
    serial = Date.now()
    if (state.settings_hash && currentHash !== state.settings_hash) {
      log.info(`Settings changed on disk (external update detected). New serial: ${serial}`)
    } else {
      log.debug(`Initialising settings serial: ${serial}`)
    }
    await writeStateFile({ settings_serial: serial, settings_hash: currentHash })
  }

  if (updateState) utils.setSettingsSerial(serial)

  return { settings, node, serial }
}

/**
 * Loads the Morio keys file from disk
 */
export async function loadKeysFromDisk(updateState = true) {
  const state = await readStateFile()
  const serial = state.keys_serial || false
  if (updateState) utils.setKeysSerial(serial)

  const keys = await readJsonFile('/etc/morio/keys.json')

  return { keys, serial }
}

/**
 * Loads the most recent Morio subca file from disk
 */
export async function loadSubcaFromDisk() {
  const subcaSerial = await getSubcaSerial()

  /*
   * Now read the subca file
   */
  const subca = await readJsonFile(`/etc/morio/subca.${subcaSerial}.json`)

  return { subca, subcaSerial }
}

/**
 * Loads the data required to join a cluster node from disk
 * This is only used for the initial cluster join
 * Rather than an elaborate scheme to sync state, we merely
 * provide what is written to disk, and let the other node
 * figure it out.
 */
export async function loadClusterDataFromDisk() {
  const settingsData = await loadSettingsFromDisk()
  const keysData = await loadKeysFromDisk()

  return {
    settings: settingsData.settings,
    settings_serial: settingsData.serial,
    keys: keysData.keys,
    keys_serial: keysData.serial,
  }
}

export async function templateSettings(settings, tokens = false) {
  if (!tokens) {
    tokens = {}
    // Build the tokens object
    for (const [key, val] of Object.entries(settings.tokens?.vars || {})) {
      tokens[key] = val
    }
    for (const [key, val] of Object.entries(settings.tokens?.secrets || {})) {
      try {
        const clear = await utils.unwrapSecret(key, val)
        tokens[key] = clear
      } catch (err) {
        if (val.vault)
          log.error(
            `Failed to unwrap secret: ${key}. ${err.message ? 'Request to Vault failed: ' + err.message : ''}`
          )
      }
    }
  }

  /*
   * The following tokens are auto-added and cannot be changed:
   */
  for (const preset of ['MORIO_VERSION', 'MORIO_VERSION_TAG']) {
    tokens[preset] = utils.getPreset(preset)
  }

  // Now template the settings
  let newSettings
  try {
    newSettings = JSON.parse(
      mustache.render(
        JSON.stringify(settings),
        tokens,
        {},
        {
          tags: utils.getPreset('MORIO_TEMPLATE_TAGS'),
        }
      )
    )
  } catch (err) {
    log.warn(err, 'Failed to template out settings')
  }

  return newSettings
}

function generateDataChecksum(data) {
  const keys = utils.getKeys()
  return hash(JSON.stringify(data) + keys.cluster + keys.rpwd)
}

function validateDataChecksum(data, checksum) {
  return checksum === generateDataChecksum(data)
}

export function dataWithChecksum(data) {
  return { data, checksum: generateDataChecksum(data) }
}

export function validDataWithChecksum({ data, checksum }) {
  return validateDataChecksum(data, checksum)
}

export function unsealKeyData(keydata) {
  const unseal = hash(keydata.seal.salt + keydata.seal.hash)
  const { encrypt, decrypt, isEncrypted } = encryptionMethods(
    unseal,
    hash(keydata.seal.salt + unseal),
    log
  )
  if (!utils.encrypt) utils.encrypt = encrypt
  if (!utils.decrypt) utils.decrypt = decrypt
  if (!utils.isEncrypted) utils.isEncrypted = isEncrypted

  /*
   * Return unsealed key data
   */
  return decrypt(keydata.data)
}

export const autoGeneratedHeader =
  '/*\n * This file is auto-generated by Morio Core\n * Any manual changes will be overwritten\n */\n'

export async function writeKeyData(keys, serial) {
  log.debug(`Writing key data to keys.json (serial: ${serial})`)
  const keydata = {
    data: await utils.encrypt(keys),
    key: keys.private,
    seal: keys.seal,
  }

  const result = await writeJsonFile('/etc/morio/keys.json', keydata, log, 0o600)
  if (result) await writeStateFile({ keys_serial: serial })

  return result
}

export async function writeNodeData(node) {
  log.debug(`Writing node data to node.json`)

  return await writeJsonFile(`/etc/morio/node.json`, node)
}

export async function writeSettingsData(settings, serial) {
  /*
   * Keep preseeded keys out of the settings
   */
  const saveSettings = cloneAsPojo(settings)
  if (typeof saveSettings.preseed?.keys !== 'undefined') delete saveSettings.preseed.keys
  utils.setSettings(saveSettings)

  /*
   * Now ensure token secrecy before we write to disk
   */
  if (saveSettings.tokens?.secrets) {
    saveSettings.tokens.secrets = utils.ensureTokenSecrecy(saveSettings.tokens.secrets)
    utils.setSettings(saveSettings)
  }

  log.debug(`Writing settings to settings.json (serial: ${serial})`)

  const result = await writeJsonFile('/etc/morio/settings.json', saveSettings)
  if (result) {
    /*
     * Hash the overlay-applied content — this is what loadSettingsFromDisk
     * will see on the next reload, so it must match to avoid a spurious serial bump.
     */
    const resolved = await applyOverlayFiles(cloneAsPojo(saveSettings), log)
    const settingsHash = hash(JSON.stringify(resolved))
    await writeStateFile({ settings_serial: serial, settings_hash: settingsHash })
  }

  return result
}
