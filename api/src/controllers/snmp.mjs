import { utils, log } from '../lib/utils.mjs'
import axios from 'axios'

/**
 * This KV controller handles API access to the KV store.
 *
 * @returns {object} Controller - The KV controller object
 */
export function Controller() {}

/**
 * Fetch SNMP data from SNMP proxy and convert it to JSON
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.read = async function (req, res) {
  const base = `http://morio-snmpproxy.internal:${utils.getPreset('MORIO_SNMPPROXY_HTTP_PORT')}/snmp`
  const params = new URLSearchParams()
  for (const param of ['auth', 'module', 'target']) {
    if (req.query[param]) {
      const val = String(req.query[param])
      if (val.length > 255) return res.status(400).send({ error: `Parameter '${param}' too long` })
      params.append(param, val)
    }
  }
  const url = params.size ? `${base}?${params.toString()}` : base

  let result
  try {
    result = await axios.get(url)
  } catch (err) {
    log.warn(`SNMP proxy request failed: err.message`)
    return utils.sendErrorResponse(res, 'morio.api.internal.error', req.url)
  }

  const pojo = result && result.data ? prometheusToPojo(result.data) : false

  return pojo
    ? res.status(200).send(pojo)
    : utils.sendErrorResponse(res, 'morio.api.internal.error', req.url)
}

/**
 * Converts Prometheus data to a POJO (plain old javascript object)
 *
 * @param {string} prom - Prometheus data (text blob)
 * @returns {Object} - Prometheus data as a POJO
 */
function prometheusToPojo(promText) {
  const pojo = {}
  let currentMetricName = null
  let currentHelp = null
  let currentType = null

  const lines = promText.split('\n')

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    // Parse HELP lines
    if (line.startsWith('# HELP')) {
      const match = line.match(/^# HELP (\S+) (.+)$/)
      if (match) {
        currentMetricName = match[1]
        currentHelp = match[2]
        if (!pojo[currentMetricName])
          pojo[currentMetricName] = {
            help: currentHelp,
            type: null,
            samples: [],
          }
      }
      continue
    }

    // Parse TYPE lines
    if (line.startsWith('# TYPE')) {
      const match = line.match(/^# TYPE (\S+) (\S+)$/)
      if (match) {
        currentMetricName = match[1]
        currentType = match[2]
        if (!pojo[currentMetricName])
          pojo[currentMetricName] = {
            help: null,
            type: currentType,
            samples: [],
          }
        else pojo[currentMetricName].type = currentType
      }
      continue
    }

    // Skip other comments
    if (line.startsWith('#')) continue

    // Parse sample lines: metricName{labels} value [timestamp]
    const sampleMatch = line.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{.*?\})?\s+(\S+)(\s+\S+)?$/)
    if (sampleMatch) {
      const [, name, labelsStr, value, timestamp] = sampleMatch

      // Parse labels into an object
      const labels = {}
      if (labelsStr) {
        const labelContent = labelsStr.slice(1, -1) // strip { }
        const labelMatches = labelContent.matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)
        for (const [, k, v] of labelMatches) labels[k] = v
      }

      const sample = {
        labels,
        value: isNaN(Number(value)) ? value : Number(value),
      }

      if (timestamp) sample.timestamp = Number(timestamp.trim())

      if (!pojo[name])
        pojo[name] = {
          help: null,
          type: null,
          samples: [],
        }
      pojo[name].samples.push(sample)
    }
  }

  return pojo
}
