import { Store, unshift } from '#shared/store'
import { logger } from '#shared/logger'
import { getPreset, inProduction } from '#config'
import { randomString } from '#shared/crypto'
import { errors } from '../errors.mjs'
import { validate as validateMethod } from '../schema.mjs'
import { restClient } from '#shared/network'

/*
 * Export a log object for logging via the logger
 */
export const log = logger(getPreset('MORIO_API_LOG_LEVEL'), 'api')

/*
 * Add a todo log method to make it easy to spot things still to be done
 */
log.todo = (a, b) => {
  const location = new Error().stack.split('\n')[2]

  return typeof a === 'object'
    ? log.debug(a, `🟠 ${b}${location}`)
    : log.debug(`🟠 ${a}${location}`)
}

/*
 * An error handler for the core API
 */
const coreErrorHandler = ({ options, err }) => {
  if (err?.code === 'ECONNREFUSED')
    return log.debug(`Connection refused when connecting to core. Perhaps it's reloading?`)

  return log.warn(
    {
      url: (options.baseURL || '') + options.url,
      method: options.method,
      error: err,
    },
    `Core API error`
  )
}

/*
 * This store instance will hold our state, but won't be exported.
 * Only through the utility methods below will we allow changing state.
 * We're also initializing it with some data at start time.
 */
const store = new Store(log)
  .set('state.start_time', Date.now())
  .set('state.reload_count', 0)
  .set('prefix', getPreset('MORIO_API_PREFIX'))
  .set('info', {
    about: 'Morio Management API',
    channel: getPreset('MORIO_RELEASE_CHANNEL'),
    name: '@itsmorio/api',
    production: inProduction(),
    version: getPreset('MORIO_CONTAINER_TAG'),
  })

/*
 * Export an utils instance to hold utility methods
 */
export const utils = new Store(log)

/*           _   _
 *  __ _ ___| |_| |_ ___ _ _ ___
 * / _` / -_)  _|  _/ -_) '_(_-<
 * \__, \___|\__|\__\___|_| /__/
 * |___/
 * Methods to get data from the store (aka state)
 */

/**
 * Helper method to get the broker count
 *
 * @return {number} count - The number of broker nodes
 */
utils.getBrokerCount = () => utils.getSettings('cluster.broker_nodes', []).length

/**
 * Helper method to get a list of all FQDNS for broker nodes
 *
 * @return {array} list - The list of all broker node FQDNs
 *
 */
utils.getBrokerFqdns = () => utils.getSettings('cluster.broker_nodes', [])

/*
 * Returns the FQDN of the node running the cache service, or false if we do not run a cache service.
 */
utils.getCacheNode = () => {
  if (utils.isEphemeral()) return false
  if (utils.getFlag('ENFORCE_SERVICE_CACHE') || utils.isTapWanted()) {
    /*
     * We need a cache service, but where do we run it?
     * Do we have a specific cache node in the settings?
     */
    const cacheNode = utils.getSettings('flanking_services.cache.nodes', [])?.[0]
    if (cacheNode) return cacheNode
    /*
     * No explicit cache node configured.
     * We will run it on the node with the lowest serial.
     * First we check flanking nodes, finally we try broker nodes.
     */
    return utils.getNodeFqdnFromSerial(
      utils.getFlankingCount() > 0
        ? utils.getLowestFlankingNodeSerial()
        : utils.getLowestBrokerNodeSerial()
    )
  }

  return false
}

/**
 * Helper method to get the cluster Fqdn
 *
 * @return {string} fqdn - The cluster's FQDN
 */
utils.getClusterFqdn = () => {
  const nodes = utils.getBrokerCount()

  return nodes > 1
    ? utils.getSettings('cluster.fqdn')
    : utils.getSettings(['cluster', 'broker_nodes', 0])
}

/**
 * Helper method to get the cluster UUID
 *
 * @return {string} uuid - The cluster's uuid
 */
utils.getClusterUuid = () => store.get('state.cluster.uuid')

/**
 * Helper method to get the core status
 *
 * @return {object} state - The core status
 */
utils.getCoreStatus = () => store.get('status.core')

/**
 * Helper method to get a flag from the settings
 *
 * @param {string} flag - The flag name to retrieve
 * @return {mixed} data - Whatever is stored under the flag
 */
utils.getFlag = (flag) => store.get(['settings', 'resolved', 'tokens', 'flags', flag], false)

/**
 * Helper method to get the number of flanking nodes
 *
 * @return {number} count - The number of flanking nodes
 *
 */
utils.getFlankingCount = () => utils.getSettings('cluster.flanking_nodes', []).length

/**
 * Helper method to get a list of all FQDNS for flanking nodes
 *
 * @return {array} list - The list of all flanking node FQDNs
 *
 */
utils.getFlankingFqdns = () => utils.getSettings('cluster.flanking_nodes', [])

/**
 * Helper method to get the info from the store
 *
 * @return {string} prefix - The API prefix
 */
utils.getInfo = () => store.get('info')

/**
 * Helper method to get the IP address from the request
 *
 * Note that this supports IPv4 and IPv4-mapped IPv6 addresses
 * but won't handle real IPv6 addresses. Since this is only used
 * on the internal Docker network, that is fine. But don't use this
 * for something where the request might be from a real IPv6 address
 *
 * @param {object} req - The request object
 * @return {string} ip - The IPv4 address
 */
utils.getIpFromRequest = (req) =>
  req.socket.remoteAddress.startsWith('::ffff:')
    ? req.socket.remoteAddress.substring(7)
    : req.socket.remoteAddress

/**
 * Helper method to het the keys
 *
 * @return {object} keys - The keys data
 */
utils.getKeys = () => store.get('keys')

/**
 * Helper method to get the lowest serial among broker nodes
 *
 * @return {number} serial - The lowest broker node serial
 */
utils.getLowestBrokerNodeSerial = () => {
  if (utils.isEphemeral()) return false
  // This is easy, it's always 1
  return 1
}

/**
 * Helper method to get the lowest serial among flanking nodes
 *
 * @return {number} serial - The lowest flanking node serial
 */
utils.getLowestFlankingNodeSerial = () => {
  if (utils.isEphemeral()) return false
  if (utils.getFlankingCount() < 1) return false
  // This is easy, it's always 101
  return 101
}

/**
 * Helper method to get the FQDN of the local node
 *
 * @return {string} fqdn - The local node's FQDN
 */
utils.getNodeFqdn = () => store.get('state.node.fqdn', false)

/**
 * Helper method to get the FQDN of a node based on its serial
 *
 * @param {number} serial - The node serial
 * @return {string} ip - This node's fully qualified domain name (FQDN)
 */
utils.getNodeFqdnFromSerial = (serial) =>
  serial
    ? serial > 100
      ? utils.getSettings('cluster.flanking_nodes', [])[Number(serial) - 101] || false
      : utils.getSettings('cluster.broker_nodes', [])[Number(serial) - 1] || false
    : false

/**
 * Helper method to get a list of all FQDNS for flanking nodes
 *
 * @return {array} list - The list of all flanking node FQDNs
 *
 */
utils.getAllNodesFqdns = () => [...utils.getBrokerFqdns(), ...utils.getFlankingFqdns()]

/**
 * Helper method to get the correct network name from presets
 *
 * @return {string} name - Name of the network
 */
utils.getNetworkName = () => utils.getPreset('MORIO_NETWORK')

/**
 * Helper method to get the node_serial of the local node
 *
 * @return {number} node_serial - The local node's serial
 */
utils.getNodeSerial = () => store.get('state.node.serial', false)

/**
 * Helper method to get the node UUID
 *
 * @return {string} uuid - The local node's uuid
 */
utils.getNodeUuid = () => store.get('state.node.uuid')

/*
 * OIDC client cache TTL
 * Clients are rebuilt via autodiscovery after this
 * interval to pick up key rotations and endpoint changes.
 */
const OIDC_CLIENT_CACHE_TTL = 3_600_000 // 1 hour

/**
 * Helper method to get an OIDC client for a given OIDC identity provider ID
 *
 * Returns false (triggering a rebuild) if the client is older than OIDC_CLIENT_CACHE_TTL.
 *
 * @param {string} id - The id of the oidc identity provider
 * @return {object|bool} client - The client if found and fresh, or false when not
 */
utils.getOidcClient = (id) => {
  const entry = store.get(['oidc', 'clients', id], false)
  if (!entry) return false
  if (Date.now() - entry.cachedAt > OIDC_CLIENT_CACHE_TTL) {
    store.unset(['oidc', 'clients', id])
    return false
  }
  return entry.client
}

/**
 * Helper method to get OIDC PKCE data from the database
 *
 * @param {string} id - The id of the oidc identity provider
 * @param {string} state - The OIDC state parameter
 * @return {object|bool} pkce - The PKCE data if found, or false when not
 */
utils.getOidcPkce = async (id, state) => {
  if (!utils.db) return store.get(['oidc', 'pkce', id, state], false)
  const [status, result] = await utils.db.read(
    `SELECT verifier, role FROM oidc_pkce WHERE state=:state AND provider_id=:provider_id AND created_at > datetime('now', '-10 minutes')`,
    { state: String(state), provider_id: String(id) }
  )
  if (status !== 200) return false
  const cols = result?.results?.[0]?.columns
  const rows = result?.results?.[0]?.values
  if (!cols || !rows || rows.length === 0) return false
  const row = rows[0]
  const obj = {}
  for (const i in cols) obj[cols[i]] = row[i]
  return { verifier: obj.verifier, role: obj.role }
}

/**
 * Helper method to get the API prefix
 *
 * @return {string} prefix - The API prefix
 */
utils.getPrefix = () => getPreset('MORIO_API_PREFIX')

/**
 * Helper method to get a preset
 *
 * This wraps getPreset() to output trace logs about how presets are resolved
 * This is surprisingly helpful during debugging
 *
 * @param {string} key - Name of the environment variable (or default) to return
 * @param {string} dflt - The fallback value to use (default)
 * @param {object} opts - An object to further control how this method behaves
 * @param {mixed} opts.dflt - Optional fallback/default for the requested key if the value is not set in env or presets
 * @param {string} opts.as - Optional type to cast the result to. One of bool, string, or number
 * @param {object} opts.alt - Optional object holding key/values that will be used as fallback/default if key is not set in env or presets. Takes precedence over opts.dflt
 * @param {object} opts.force - Optional object holding key/values that will override what is stored in env or presets
 * @return {mixed} value - The value in the environment variable of default
 */
utils.getPreset = (key, dflt, opts) => {
  const result = getPreset(key, dflt, opts)
  log.trace(`Preset ${key} = ${result}`)

  return result
}

/**
 * Helper method to get all presets
 */
utils.getPresets = () => store.get('presets', {})

/**
 * Helper method to get the provider IDs
 *
 * @return {array} ids - The list of provider IDs
 */
utils.getProviderIds = () => Object.keys(utils.getSettings('iam.providers', {}))

/**
 * Helper method to get the reload_count
 *
 * @return {number} time - The reload_count value
 */
utils.getReloadCount = () => store.get('state.reload_count')

/**
 * Helper method to get the sanitized settings
 *
 * Node that unlike getSettings, this always returns the entire object
 * as it's only used in the route to provide this object to the API
 *
 * @return {object} settings - The sanitized settings object
 */
utils.getSanitizedSettings = () => store.get('settings.sanitized')

/**
 * Helper method to facilitate getting resolved settings
 *
 * Note that not providing a dflt fallback value will log a WARN message
 * So if you are not sure whether the value is there, provide a fallback, even if it's false
 *
 * @param {string|array} path - Path to the key in settings, as an array or dot.notation.triung
 * @param {mixed} dflt - A default value to return if none is found
 * @return {mixed} data - The requested settings data
 */
utils.getSettings = (path, dflt) =>
  path === undefined
    ? store.get('settings.resolved', dflt)
    : store.get(unshift(['settings', 'resolved'], path), dflt)

/**
 * Helper method to get the settings_serial
 *
 * @return {number} data - The settings_serial
 */
utils.getSettingsSerial = () => store.get('state.settings_serial', 0)

/**
 * Helper method to get the start_time
 *
 * @return {number} time - The start_time timestamp
 */
utils.getStartTime = () => store.get('state.start_time')

/*          _   _
 *  ___ ___| |_| |_ ___ _ _ ___
 * (_-</ -_)  _|  _/ -_) '_(_-<
 * /__/\___|\__|\__\___|_| /__/
 * Methods to set/save data in/to the store (aka state)
 */

/**
 * Helper method to store the cluster UUID
 *
 * @param {string} uuid - The clusters's uuid
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setClusterUuid = (uuid) => {
  store.set('state.cluster.uuid', uuid)
  return utils
}

/**
 * Helper method to store the core status
 *
 * @param {object} coreState - The core state
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setCoreStatus = (coreStatus) => {
  store.set('status.core', coreStatus)
  return utils
}

/**
 * Helper method to store the epehemral state value
 *
 * @param {bool} val - Truthy or falsy value to detemine the ephemeral state
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setEphemeral = (val) => {
  store.set('state.ephemeral', val ? true : false)
  return utils
}

/**
 * Helper method to store the keus
 *
 * @param {object} config - The keys object
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setKeys = (keys) => {
  store.set('keys', keys)
  return utils
}

/**
 * Helper method to store a new Morio Root Token
 *
 * @param {string} mrtHash - The password hash of the new Morio root token
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setKeysMrt = (mrtHash) => {
  store.set('keys.mrt', mrtHash)
  return utils
}

/**
 * Helper method to store the node FQDN
 *
 * @param {string} fadn - The node's FQDN
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setNodeFqdn = (fqdn) => {
  store.set('state.node.fqdn', fqdn)
  return utils
}

/**
 * Helper method to store the node serial
 *
 * @param {number} serial - The node's serial
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setNodeSerial = (serial) => {
  store.set('state.node.serial', serial)
  return utils
}

/**
 * Helper method to store the node UUID
 *
 * @param {string} uuid - The node's uuid
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setNodeUuid = (uuid) => {
  store.set('state.node.uuid', uuid)
  return utils
}

/**
 * Helper method to store OIDC PKCE data in the database
 *
 * @param {string} id - The id of the OIDC identity provider
 * @param {string} state - The state parameter in the OIDC flow
 * @param {object} data - The PKCE data to store (verifier, role)
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setOidcPkce = async (id, state, data) => {
  if (!utils.db) {
    store.set(['oidc', 'pkce', id, state], data)
    return utils
  }
  // Prune stale entries (older than 10 minutes) to avoid unbounded growth
  await utils.db.write(`DELETE FROM oidc_pkce WHERE created_at < datetime('now', '-10 minutes')`)
  await utils.db.write(
    `INSERT OR REPLACE INTO oidc_pkce (
      state, provider_id, verifier, role, created_at
    ) VALUES (
      :state, :provider_id, :verifier, :role, :created_at
    )`,
    {
      state: String(state),
      provider_id: String(id),
      verifier: String(data.verifier),
      role: data.role ? String(data.role) : null,
      // See: https://github.com/rqlite/rqlite/issues/2592
      created_at: new Date().toISOString().replace('T', ' ').substring(0, 19),
    }
  )
  return utils
}

/**
 * Helper method to store OIDC clients with a cache timestamp
 *
 * @param {string} id - The id of the OIDC identity provider
 * @param {object} client - The OIDC client
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setOidcClient = (id, client) => {
  store.set(['oidc', 'clients', id], { client, cachedAt: Date.now() })
  return utils
}

/**
 * Evict all cached OIDC clients so they are rebuilt on next use.
 * Called on settings reload so config changes take effect immediately.
 *
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.clearOidcClients = () => {
  store.unset('oidc.clients')
  return utils
}

/**
 * Helper method to store the presets
 *
 * @param {object} presets - The presets
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setPresets = (presets) => {
  store.set('presets', presets)
  return utils
}

/**
 * Helper method to store the settings_serial
 *
 * @param {number} serial - The settings_serial
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setSettingsSerial = (settings_serial) => {
  store.set('state.settings_serial', settings_serial)
  return utils
}

/**
 * Helper method to store the sanitized settings
 *
 * @param {object} settings - The sanitized settings
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setSanitizedSettings = (sanitized_settings) => {
  store.set('settings.sanitized', sanitized_settings)
  return utils
}

/**
 * Helper method to store the settings
 *
 * @param {object} settings - The settings
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.setSettings = (settings) => {
  store.set('settings.resolved', settings)
  return utils
}

/*     _           _
 *  __| |_  ___ __| |__ ___
 * / _| ' \/ -_) _| / /(_-<
 * \__|_||_\___\__|_\_\/__/
 * Checks for things, returns true or false only
 */

/**
 * Helper method to see whether a node is a broker node
 *
 * @return {bool} brokerNode - True if the local node is a broker node, false if not
 */
utils.isBrokerNode = () => (utils.getNodeSerial() < 100 ? true : false)

/**
 * Helper method to see whether the config is resolved
 *
 * @return {bool} resolved - True if the config is resolved, false if not
 */
utils.isConfigResolved = () => (store.get('state.config_resolved') ? true : false)

/**
 * Helper method for returning ephemeral state
 *
 * @return {bool} ephemeral - True if ephemeral, false if not
 */
utils.isEphemeral = () => (store.get('state.ephemeral', false) ? true : false)

/**
 * Helper method for returning reloading state
 *
 * @return {bool} reloading - True if reloading, false if not
 */
utils.isReloading = () => (store.get('state.reloading', false) ? true : false)

/**
 * Helper method for determining whether the tap service is wanted
 *
 * @return {bool} wanted - True if Tap is wanted
 */
utils.isTapWanted = async () => {
  // We need to check the seeded content report for processors
  const report = await utils.kv.get('.internal.morio.reports.seeded_content')
  const processors = report[0]?.data?.processors?.counters?.processors

  return processors ? true : false
}

/*  _                     __
 * | |_ _ _ __ _ _ _  ___/ _|___ _ _ _ __  ___ _ _ ___
 * |  _| '_/ _` | ' \(_-<  _/ _ \ '_| '  \/ -_) '_(_-<
 *  \__|_| \__,_|_||_/__/_| \___/_| |_|_|_\___|_| /__/
 * Mutate data in the store/state
 */

/**
 * Helper method to mark the start of a reload
 *
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.beginReload = () => {
  log.debug('Resolving Morio Configuration')
  store.set('state.config_resolved', false)
  store.set('state.reloading', true)
  return utils
}

/**
 * Helper method to mark the start of a reload
 *
 * @return {object} utils - The utils instance, making this method chainable
 */
utils.endReload = () => {
  store.set('state.config_resolved', true)
  store.set('state.reload_count', Number(store.get('state.reload_count')) + 1)
  store.set('state.reload_time', Date.now())
  store.set('state.reloading', false)
  const serial = store.get('state.settings_serial', false)
  log.info(`Morio API Ready - Configuration Resolved - Settings: ${serial ? serial : 'Ephemeral'}`)
  return utils
}

/*      _   _
 *  ___| |_| |_  ___ _ _
 * / _ \  _| ' \/ -_) '_|
 * \___/\__|_||_\___|_|
 * Utility methods that do not use store data or presets
 */

/**
 * Turn input into a string
 *
 * @param {mixes} input - The input
 * @return {string} str - The input as a string
 */
utils.asString = (input) => {
  if (typeof input === 'string') return input
  if (typeof input === 'object') return JSON.stringify(input)
  return `${input}`
}

/**
 * Clear OIDC PKCE data after an OIDC flow (single-use enforcement)
 *
 * @param {string} id - The id of the OIDC identity provider
 * @param {string} state - The OIDC state parameter
 */
utils.clearOidcPkce = async (id, state) => {
  if (!utils.db) {
    store.unset(['oidc', 'pkce', id, state])
    return
  }
  await utils.db.write(`DELETE FROM oidc_pkce WHERE state=:state AND provider_id=:provider_id`, {
    state: String(state),
    provider_id: String(id),
  })
}

/*
 * Token epoch allows global JWT revocation
 *
 * Every issued JWT carries an `epoch` claim. When the epoch is rotated,
 * all previously issued tokens are immediately rejected.
 *
 * The epoch is persisted in KV (RQLite) so it survives restarts, and
 * cached in the in-process store for TOKEN_EPOCH_CACHE_TTL milliseconds
 * to avoid a database lookup on every authenticated request.
 */
const TOKEN_EPOCH_CACHE_TTL = 30_000 // 30 seconds

utils.getTokenEpoch = async () => {
  const cached = store.get('token.epoch')
  if (cached && Date.now() - cached.cachedAt < TOKEN_EPOCH_CACHE_TTL) return cached.value

  // Cache miss or expired, grab from KV
  if (!utils.kv) return null
  const result = await utils.kv.get('.internal/morio/token/epoch')
  if (result[1] === null && result[0]) {
    store.set('token.epoch', { value: result[0], cachedAt: Date.now() })
    return result[0]
  }

  // KV read failed, return stale cache rather than rejecting all tokens
  return cached?.value || null
}

utils.setTokenEpoch = async (epoch) => {
  await utils.kv.set('.internal/morio/token/epoch', epoch)
  store.set('token.epoch', { value: epoch, cachedAt: Date.now() })
  return utils
}

/*
 * Called once at startup (after KV is available) to ensure an epoch exists.
 * If none is stored yet this is a fresh install, so we generate one.
 * Either way the cache is warmed so the first auth check is free.
 */
utils.initTokenEpoch = async () => {
  if (!utils.kv) return
  const result = await utils.kv.get('.internal/morio/token/epoch')
  if (result[1] === 404) {
    const epoch = randomString(32)
    await utils.kv.set('.internal/morio/token/epoch', epoch)
    store.set('token.epoch', { value: epoch, cachedAt: Date.now() })
    log.debug('Token epoch initialised')
  } else if (result[1] === null && result[0]) {
    store.set('token.epoch', { value: result[0], cachedAt: Date.now() })
    log.debug('Token epoch loaded from KV')
  }
}

/*
 * Shared headers object for the Core client. These are mutated in-place when
 * the bootstrap secret is received from Core, so all subsequent requests carry
 * the secret.
 */
const coreClientHeaders = {}

/**
 * Returns a pre-configured Core API client
 */
utils.coreClient = restClient(
  `http://${getPreset('MORIO_CONTAINER_PREFIX')}core.internal:${getPreset('MORIO_CORE_PORT')}`,
  coreErrorHandler,
  { headers: coreClientHeaders }
)

/**
 * Store the Core bootstrap secret and inject it into all subsequent Core requests
 *
 * @param {string} secret - The bootstrap secret received from Core via GET /reload
 */
utils.setCoreSecret = (secret) => {
  if (secret) coreClientHeaders['x-morio-core-secret'] = secret
}

/**
 * Add helper method for sending RFC7807 error responses
 *
 * @param {object} res - The response object from Express
 * @param {string|object} tempalte - Either a string for a know tempate, or a customg object holding the response data
 * @param {bool|string} route - The API route to construct the instance string, or false if there is none
 */
utils.sendErrorResponse = (res, template, url = false, extraData = {}) => {
  let data = {}
  /*
   * Allow passing in an error template name
   */
  if (typeof template === 'string') {
    if (errors[template])
      data = { ...errors[template], type: utils.getPreset('MORIO_ERRORS_WEB_PREFIX') + template }
    else {
      store.log.error(
        `The sendErrorResponse method was called with a template string that is not a known error template: ${template}`
      )
      return res.status(500).send().end()
    }
  }

  /*
   * Add the instance
   */
  data.instance =
    `http://${getPreset('MORIO_CONTAINER_PREFIX')}api.internal:${utils.getPreset('MORIO_API_PORT')}` +
    (data.route ? data.route : url ? url : '')

  return res
    .type('application/problem+json')
    .status(data.status)
    .send({ ...data, ...extraData })
    .end()
}

/**
 * Add validate method for eacy access
 */
utils.validate = validateMethod
