import { cache as valkey } from './cache.mjs'
import ipaddr from 'ipaddr.js'
import { node } from '../config/tap.mjs'
import { createHash, randomBytes, randomUUID } from 'crypto'
import querystring from 'querystring'
import get from 'lodash/get.js'
import set from 'lodash/set.js'

/*
 * These are functions that we place at the top because while
 * Javascript will hoist these at run-time, the linter will trip
 * up when we call them prior to their definition
 */

/**
 * Finds and returns a timestamp from the passed ECS data
 *
 * @param {object} data - The data structured according to ECS
 * @return {number} timestamp - The JS timestamp (ms since epoch)
 */
function when(data) {
  if (data?.['@timestamp']) return new Date(data['@timestamp']).getTime()
  if (data?.time) return new Date(data.time).getTime()
  if (data?.timestamp) return new Date(data.timestamp).getTime()

  return tools.time.now()
}

/**
 * This generates a key, which is a string value
 *
 * @param {array} data - The various key parts
 * @param {string} spacer - The key spacer
 * @return {string} key - The generated key
 */
function generateKey(data, spacer) {
  return data
    .map((p) => (p ? String(p).replace(/\|/g, '_') : 'undefined'))
    .join(spacer)
    .toLowerCase()
}

/*
 * This is out exported object, which we'll populate below
 */
export const tools = {}

/* ----------------------------------------------------------------------*/
/*   CACHE TOOLS - Helpers to deal with Valkey caching                   */
/* ----------------------------------------------------------------------*/

/**
 * A helper function to log ValKey pipeline errors
 *
 * The important thing to keep in mind is that this will not actually log.
 * Instead it will put data in the ValKey cache (aka notes).
 * The reason is that stream processors process log lines.
 * If a problem occurs that would cause us to logs, those logs would again
 * be picked up, potentially creating a snowball effect.
 *
 * To avoid that, we 'log' issues to a completely different mechanism, the cache.
 *
 * @param {object} result  - The result from the pipeline
 * @param {object} info  - Any additional data
 */
function logCacheErrors(result, info) {
  if (result !== null) tools.cache.note(`ValKey pipeline error`, { result, info })
}

/*
 * Attached helper methods to cache data in Redis/Valkey to the tools object
 */
tools.cache = {
  /**
   * Cache an audit event
   *
   * @param {object} data - The data to cache
   * @param {object} settings - The processor settings
   */
  audit: async function cacheAudit(data, settings = {}) {
    // These come from the settings
    const {
      cap = 150, // Set to zero to disable
      hostCap = 25, // Set to zero to disable
      userCap = 25, // Set to zero to disable
    } = settings

    // Cache only stores strings, so stringify the data
    const d = tools.format.stringify({ ...data, timestamp: when(data) })

    // Prepare ValKey commands
    const ops = valkey.pipeline()

    // Cache audit event
    if (cap) ops.lpush('audit', d).ltrim('audit', 0, cap)

    // Cache per host
    if (hostCap && typeof data.host === 'string') {
      const key = tools.create.key('audit', 'host', data.host)
      ops.lpush(key, d).ltrim(key, 0, hostCap)
    }
    if (userCap && typeof data.user?.name === 'string') {
      const key = tools.create.key('audit', 'user', data.user.name)
      ops.lpush(key, d).ltrim(key, 0, userCap)
    }

    // Run ValKey pipeline
    ops.exec((result) => logCacheErrors(result, { in: 'cacheAudit', settings, data }))
  },

  /**
   * Cache an event
   *
   * @param {object} data - The data to cache
   * @param {object} settings - The processor settings
   */
  event: async function cacheEvent(data, settings = {}) {
    // These come from the settings
    const {
      cap = 150, // Set to zero to disable
    } = settings

    // Run ValKey pipeline
    valkey
      .pipeline()
      .lpush('events', tools.format.stringify({ ...data, timestamp: when(data) }))
      .ltrim('events', 0, cap)
      .exec((result) => logCacheErrors(result, { in: 'cacheEvent', settings, data }))
  },

  /**
   * Cache a healthcheck event
   *
   * @param {object} data - The data to cache
   * @param {object} settings - The processor settings
   */
  healthcheck: async function cacheHealthcheck(data, settings = {}) {
    // These limits can be set in the settings
    const {
      cap = 300,
      hostCap = 100, // Set to zero to disable
    } = settings

    // Create cache key
    const key = tools.create.key('check', data.id)

    // Cache only stores strings, so stringify the data
    const d = tools.format.stringify({ ...data, timestamp: when(data) })

    // Prepare ValKey commands
    const ops = valkey.pipeline().lpush(key, d).ltrim(key, 0, cap)

    // Cache per host
    if (hostCap && typeof data.host?.id === 'string') {
      const key = tools.create.key('hostchecks', data.host)
      ops.lpush(key, d).ltrim(key, 0, hostCap)
    }

    // Run ValKey pipeline
    ops.exec((result) => logCacheErrors(result, { in: 'cacheHealthcheck', settings, data }))
  },

  /**
   * Cache a log line
   *
   * @param {object} data - The data to cache
   * @param {object} params - The full params passed to the processor
   * @param {string} [customset] - A custom dataset name to use
   */
  logline: async function (data, params, customset) {
    // Extract what we need from params
    const { module = '*', hostid = 'unknown-host', settings = {} } = params
    const dataset = customset ? customset : params.dataset || '*'
    const { cap = 50 } = settings

    // Cache only stores strings, so stringify the data
    const d = tools.format.stringify(data)

    // Create cache key
    const key = tools.create.key('log', hostid, module, dataset)

    // Prepare ValKey commands
    const ops = valkey.pipeline()

    // Cache the log line
    ops.lpush(key, d).ltrim(key, 0, cap)

    // Run ValKey pipeline
    ops.exec((result) =>
      logCacheErrors(result, { in: 'cachelog', dataset, log: data, settings, data: params.data })
    )
  },

  /**
   * Cache a metricset
   *
   * @param {object} data - The metrics data to cache
   * @param {obhject} params - The full params passed to the processor
   * @param {string} [customset] - A custom dataset name to use
   */
  metricset: async function cacheMetricset(data, params, customset = false) {
    // Extract what we need from params
    const { module = '*', hostid = 'unknown-host', settings = {} } = params
    const dataset = customset ? customset : params.dataset || '*'
    const { cap = 150 } = settings

    // Don't bother if we do not have the data
    if (!data) {
      return tools.cache.note('Cannot cache metrics, lacking data', { dataset, data })
    }

    // Create cache key
    const key = tools.create.key('metric', hostid, module, dataset)

    // Prepare ValKey commands
    const ops = valkey.pipeline()

    // Cache the dataset itself
    ops
      .lpush(key, tools.format.stringify({ ...data, timestamp: when(params.data) }))
      .ltrim(key, 0, cap)

    // Run ValKey pipeline
    ops.exec((result) =>
      logCacheErrors(result, { in: 'cacheMetrics', dataset, metrics: data, data: params.data })
    )
  },

  /**
   * Cache a note
   *
   * Notes are only kept in cache (not ingested)
   * They are meant for internal Morio & processor debugging, not 'real' logs
   *
   * @param {string} title - The note title
   * @param {obbject} data - Any note data
   * @param {object} settings - The processor settings
   */
  note: function cacheNote(title = 'No note title', data = {}, settings = {}) {
    // Don't bother when title is malformed
    if (typeof title !== 'string') return false

    // These can be set in the settings
    const { cap = 150 } = settings

    // Run the valkey commands
    valkey.lpush(
      'notes',
      tools.format.stringify({ title, data: data ? data : {}, timestamp: when(data) })
    )
    valkey.ltrim('notes', 0, cap)
  },

  /**
   * Cache top-x data
   *
   * @param {object} key - The key to cache under
   * @param {Array} data - Either a [key, val] array, or an array of such arrays
   * @param {object} params - The full params passed to the processor
   */
  top: async function cacheTop(key, data, limit = 10) {
    // Don't bother if data is malformed
    if (!Array.isArray(data))
      return tools.cache.note(`data passed to cacheTop needs to be an array`, data)

    // Prepare ValKey commands
    const pipeline = valkey.pipeline()
    if (Array.isArray(data[0])) {
      for (const d of data) pipeline.zadd(key, Number(d[1]), d[0])
    } else pipeline.zadd(key, Number(data[1]), data[0])
    pipeline.zremrangebyrank(key, 0, -1 * limit - 1)

    // Run ValKey pipeline
    return pipeline.exec((result) => logCacheErrors(result, { in: 'cacheTop', key, data }))
  },

  /**
   * Attach the Redis/Valkey client so that people can do fancy caching
   * operations in their stream processors if they want to
   */
  ioredis: valkey,
}

/* ----------------------------------------------------------------------*/
/*   IP TOOLS - Helpers to deal with IP addresses                        */
/* ----------------------------------------------------------------------*/

/*
 * Attach IP helper functions to the tools object
 */
tools.ip = {
  /*
   * Helper method to match a and IP to a CIDR block
   *
   * @param {string} ip - The IP address, eg: 10.6.66.123
   * @param {string} cidr - The network in CIDR notation, eg: 10.6.66.0/24
   * @return {boolean} match - True if the IP address is in the CIDR block, false if not
   */
  matchCidr: function (ip, cidr) {
    let result = false
    try {
      result = ipaddr.parse(ip).match(ipaddr.parseCIDR(cidr))
    } catch {
      // This will throw whan the data is badly formatted, so let's return false
    }

    return result
  },
}

/* ----------------------------------------------------------------------*/
/*   LINK TOOLS - Helpers to link to Morio data/pages/ui                 */
/* ----------------------------------------------------------------------*/

/*
 * Creates a markdown link
 *
 * @param {string} href - The HREF to link to
 * @param {string} title - The title/text to use for the link
 * @return {string} md - The markdown code
 */
function mdLink(href, title = false) {
  return `[${title || href}](${href})`
}

/*
 * Creates a HREF for a link to the local Morio node
 *
 * @param {string} path - The relative HREF to use
 * @return {string} href - The full HREF
 */
function localHref(path) {
  return `https://${node.fqdn}${path}`
}

/*
 * Attach link utility methods to link to the tools object
 */
tools.link = {
  md: {
    // Alias for mdLink
    to: mdLink,

    // Links to audit data
    audit: {
      /*
       * Creates a Markdown links to a host's audit page
       *
       * @param {string} uuid - The host's UUID
       * @param {string} title - The title to use for the link
       * @return {string} md - The markdown code
       */
      host: (uuid, title) => mdLink(`/boards/audit/host/${uuid}/`, title),
      /*
       * Creates a Markdown link to a page with cached logs
       *
       * @param {string} uuid - The host's UUID
       * @param {string} module - The Morio module
       * @param {string} dataset - The Morio dataset
       * @param {string} title - The title to use for the link
       * @return {string} md - The markdown code
       */
      log: (uuid, module, dataset, title) =>
        mdLink(
          `/boards/logs/show/log|${uuid}|${module}|${dataset}/`,
          title ? title : `${module}:${dataset} on ${tools.format.shortUuid(uuid)}`
        ),
      /*
       * Creates a Markdown link to a page with user audit
       *
       * @param {string} username - The username to audit
       * @param {string} title - The title to use for the link
       * @return {string} md - The markdown code
       */
      user: (username, title) =>
        mdLink(`/boards/audit/user/${username}/`, title ? title : username),
    },
    /*
     * Creates a Markdown link to a page with healthcheck data
     *
     * @param {string} id - The healthcheck ID
     * @param {string} title - The title to use for the link
     * @return {string} md - The markdown code
     */
    healthcheck: (id, title = false) => mdLink(`/boards/checks/${id}`, title),

    // Links to inventory data
    inventory: {
      /*
       * Creates a Markdown link to a host's inventory page
       *
       * @param {string} uuid - The host's UUID
       * @param {string} title - The title to use for the link
       * @return {string} md - The markdown code
       */
      host: (uuid, title = false) => mdLink(`/inventory/hosts/${uuid}/`, title),
    },
    /*
     * Creates a Markdown link to a page with cached logs
     *
     * @param {string} uuid - The host's UUID
     * @param {string} module - The Morio module
     * @param {string} dataset - The Morio dataset
     * @param {string} title - The title to use for the link
     * @return {string} md - The markdown code
     */
    logset: (host, module, dataset, title) =>
      mdLink(
        `/boards/logs/show/log|${host}|${module}|${dataset}/`,
        title ? title : `${module}/${host} logs from ${host}`
      ),
    /*
     * Creates a Markdown link to a page with cached metrics
     *
     * @param {string} uuid - The host's UUID
     * @param {string} module - The Morio module
     * @param {string} dataset - The Morio dataset
     * @param {string} title - The title to use for the link
     * @return {string} md - The markdown code
     */
    metricset: (host, module, dataset, title) =>
      mdLink(
        `/boards/metrics/show/metric|${host}|${module}|${dataset}/`,
        title ? title : `${module}/${host} metrics from ${host}`
      ),
  },

  href: {
    // Alias for localHref
    to: localHref,

    // Links to audit data
    audit: {
      /*
       * Creates a HREF for a host's audit page
       *
       * @param {string} uuid - The host's UUID
       * @return {string} href - The HREF
       */
      host: (uuid) => localHref(`/boards/audit/host/${uuid}/`),
      /*
       * Creates a HREF for a user's audit page
       *
       * @param {string} username - The username
       * @return {string} href - The HREF
       */
      user: (username) => localHref(`/boards/audit/user/${username}/`),
    },

    /*
     * Creates a link to a page with healthcheck data
     *
     * @param {string} id - The healthcheck ID
     * @return {string} href - The HREF
     */
    healthcheck: (id) => `/boards/checks/${id}`,

    // Links to inventory data
    inventory: {
      /*
       * Creates a HREF for a host's inventory page
       *
       * @param {string} uuid - The host's UUID
       * @return {string} href - The HREF
       */
      host: (uuid) => localHref(`/inventory/hosts/${uuid}/`),
    },

    /*
     * Creates a HREF for a page with cached logs
     *
     * @param {string} uuid - The host's UUID
     * @param {string} module - The Morio module
     * @param {string} dataset - The Morio dataset
     * @return {string} md - The markdown code
     */
    logset: (host, module, dataset) =>
      localHref(`/boards/logs/show/log|${host}|${module}|${dataset}/`),

    /*
     * Creates a HREF for a page with cached metrics
     *
     * @param {string} uuid - The host's UUID
     * @param {string} module - The Morio module
     * @param {string} dataset - The Morio dataset
     * @return {string} md - The markdown code
     */
    metricset: (host, module, dataset) =>
      localHref(`/boards/metrics/show/metric|${host}|${module}|${dataset}/`),
  },
}

/* ----------------------------------------------------------------------*/
/*   PRODUCE TOOLS - Helpers to write to broker topics                   */
/* ----------------------------------------------------------------------*/

// These fields are supported in structured messages
const STRUCTURED_MESSAGE_FIELDS = ['md_title', 'msg', 'md_msg', 'reps']

/*
 * Helper message to produce a structured message to Kafka
 * This means one of: alarm, alert, event, notification
 */
function produceStructuredMessage(msgType, msgData) {
  if (typeof msgData !== 'object') tools.cache.note(`Invalid ${msgType} data`, msgData)

  // Extract initial message data
  const {
    context = `${msgType}.context.missing`,
    data = null,
    host = 'unknown',
    tags = [],
    time = tools.time.now(),
    title = `Untitled ${msgType}`,
    type = `${msgType}.type.missing`,
  } = msgData

  // We want ECS compliant data, so structure message further
  const msg = {
    host: { id: host },
    tags,
    morio: {
      uuid: tools.create.uuid(),
    },
    '@timestamp': when(msgData),
  }

  // Nest under the Morio field
  msg.morio[msgType] = { context, data, time, title, type, hash: tools.create.hash(type + context) }
  for (const key of STRUCTURED_MESSAGE_FIELDS) {
    if (typeof msgData[key] !== 'undefined') msg.morio[msgType][key] = msgData[key]
  }

  // Now write to topic
  return tools.kafka.producer.send({
    topic: msgType + 's',
    messages: [
      {
        value: tools.format.stringify(msg),
        headers: {
          morio_context: msg.morio[msgType].context,
        },
      },
    ],
  })
}

/*
 * Attach helper methods to produce to the tools object
 */
tools.produce = {
  /*
   * Writes to the alarms topic, expects structured data
   *
   * @param {object} data - The data to write
   */
  alarm: (data) => produceStructuredMessage('alarm', data),

  /*
   * Writes to the alerts topic, expects structured data
   *
   * @param {object} data - The data to write
   */
  alert: (data) => produceStructuredMessage('alert', data),

  /*
   * Writes to the events topic, expects structured data
   *
   * @param {object} data - The data to write
   */
  event: (data) => produceStructuredMessage('event', data),
  /*
   * Writes to the notifications topic, expects structured data
   *
   * @param {object} data - The data to write
   */
  notification: (data) => produceStructuredMessage('notification', data),
}

/* ----------------------------------------------------------------------*/
/*   CREATE TOOLS - Helpers that create things like UUIDS or cache keys  */
/* ----------------------------------------------------------------------*/

/*
 * Attach create helpers to the tools object
 */
tools.create = {
  /*
   * Generates a context key
   * This is the same as a cache key, but uses '.' as spacer
   */
  context: (...data) => generateKey(data, '.'),

  /**
   * Generates a unique event ID
   *
   * This is a NodeJS implementation of the algorithm used by Beats add_id processor:
   * - Generate 20 random bytes
   * - Convert to base64
   * - Replace + with - and / with _ (to make it URL-safe)
   *
   * @return {string} id - The unique id
   */
  elasticId: () => randomBytes(20).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),

  /*
   * Hash method to ensure people use consistent hashes
   *
   * @param {string} input - The input to hash. A scalar is expected but we will cast to string if you pass a non-scalar.
   */
  hash: (input) =>
    createHash('sha256').update(tools.format.stringify(input), 'utf-8').digest('hex'),

  /*
   * Generates a cache key
   * This is the same as a context key, but uses '|' as spacer
   */
  key: function (...data) {
    return generateKey(data, '|')
  },

  /*
   * Generates a UUIDv4
   */
  uuid: randomUUID,

  /**
   * A helper to debug stream processors
   */
  debugHelper: function debugHelper(id) {
    if (id.length > 8) id = id.slice(0, 8)

    return {
      start: () => tools.cache.note(`[${id}] Start event processor debug`),
      msg: (msg, data) => tools.cache.note(`[${id}] ${msg}`, data),
      end: () => tools.cache.note(`[${id}] End event processor debug`),
    }
  },
}

/* ----------------------------------------------------------------------*/
/*   EXTRACT TOOLS - Helpers that extract known fields from ECS data     */
/* ----------------------------------------------------------------------*/

/*
 * Attach extract utils to the tools object
 */
tools.extract = {
  /**
   * Extracts the agent name
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} agent - The agent name
   */
  agent: (data) => data?.msg?.agent?.name || 'unknown-agent',
  /**
   * Extracts the healthcheck URL
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} url - The healthcheck URL
   */
  check: (data) => data?.url?.full || 'unknown-check',
  /**
   * Extracts the host ID
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} agent - The agent name
   */
  hostid: (data) => data?.host?.id || 'unknown-hostid',
  /**
   * Extracts the host name
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} hostname - The host name
   */
  hostname: (data) => data?.host?.name || 'unknown-hostname',
  /**
   * Extracts the message ID
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} id - The message ID
   */
  id: (data) => data?.['@metadata']._id || 'unknown-id',
  /**
   * Extracts the metricset name
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} metricset - The metricset name
   */
  metricset: (data) => data?.metricset?.name || 'unknown-metricset',
  /**
   * Extracts the module name
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} module - The module name
   */
  module: (data) => data?.labels?.['morio.module'] || 'unknown-module',
  /**
   * Extracts the message timestamp
   *
   * @params {object} data - The data provided to the processor (broker message parsed into an object)
   * @return {string} timestamp - The timestamp
   */
  timestamp: when,
}

/* ----------------------------------------------------------------------*/
/*   FORMAT TOOLS - Helpers that format strings                          */
/* ----------------------------------------------------------------------*/

tools.format = {
  /**
   * Helper method to lowercase + trim input strings
   *
   * @param {string} input - The input (eg: 'Tony Soprano ')
   * @return {string} cleaned - The cleaned output (eg: 'tony soprano')
   */
  clean: function clean(input) {
    return input === null ? null : String(input).toLowerCase().trim()
  },

  // Alias for querystring.escape
  escape: querystring.escape,

  /**
   * This turns input into a string
   *
   * @param {mixed} input - The data to stringify
   * @return {string} result - The stringified data
   */
  stringify: function (input) {
    if (typeof input === 'string') return input
    if (typeof input === 'object') {
      try {
        input = JSON.stringify(input)
      } catch (err) {
        input = `Input object cannot be serialized to JSON. Keys: ${Object.keys(input).join()}. Error: ${err.message}`
      }
    }

    return `${input}`
  },

  /**
   * Shortens a UUID
   *
   * @param {string} UUID - The UUID to shorten
   * @return {string} UU - The shortened UUID
   */
  shortUuid: (uuid) => (typeof uuid === 'string' && uuid.length > 5 ? uuid.slice(0, 5) : 'xxxxx'),
}

/* ----------------------------------------------------------------------*/
/*   TIME TOOLS - Helpers that format time                               */
/* ----------------------------------------------------------------------*/

tools.time = {
  /*
   * Converts milliseconds to seconds
   */
  ms2s: (ms) => Math.floor(ms / 1000),

  /*
   * Returns current timestamp in milliseconds
   *
   * @return {number} ms - Current timestamp in milliseconds
   */
  now: () => Date.now(),

  // See when function at the top of this file
  when,
}

/* ----------------------------------------------------------------------*/
/*   _ TOOLS - Helpers from lodash                                       */
/* ----------------------------------------------------------------------*/
tools._ = { get, set }

