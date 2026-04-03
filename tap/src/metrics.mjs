import process from 'node:process'
import http from 'node:http'
import { exec } from 'node:child_process'
import { promisify } from 'node:util'
import axios from 'axios'
import get from 'lodash/get.js'
import set from 'lodash/set.js'
import { log } from './log.mjs'

// Add async exec
const execAsync = promisify(exec)

/*
 * Optional bearer-token protection for the metrics endpoints.
 * Set MORIO_TAP_METRICS_TOKEN to a secret string to require
 * callers to present:  Authorization: Bearer <token>
 */
const METRICS_TOKEN = process.env.MORIO_TAP_METRICS_TOKEN || false

/*
 * Security headers attached to every HTTP response.
 */
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
}

// Keep track of message counts
const counters = {}
const increaseCounter = (path) => set(counters, path, get(counters, path, 0) + 1)

// Figure out how many instances/threads are running
const instance = {
  count: parseInt(process.env.instances || 1),
  id: parseInt(process.env.pm_id || 0),
}

/*
 * Starts a HTTP listener for the health and metrics endpoints
 *
 * @param {object} utils - The utils helper object
 * @return {object} server - The server object
 */
export function startMetrics(utils) {
  const metricsPort = (utils.config?.tap?.metricsPort || 9666) + instance.id
  const server = http.createServer((req, res) => handleMetricsRequest(req, res, utils))
  server.listen(metricsPort, () => {
    log.info(`Metrics endpoint listening on http://localhost:${metricsPort}/metrics`)
  })

  // Attach metrics count handler to utils object
  utils.count = increaseCounter

  return server
}

/*
 * Handle HTTP requests for metrics - Typical NodeJS request handler
 *
 * @param {object} req - The NodeJS request object
 * @param {object} res - The NodeJS response object
 * @param {object} utils - The utils helper object
 */
async function handleMetricsRequest(req, res, utils) {
  // Use a fixed base URL instead of the untrusted Host header so that
  // a crafted Host header cannot influence URL parsing.
  const url = new URL(req.url, 'http://localhost')

  // Enforce bearer-token authentication when a token is configured.
  if (METRICS_TOKEN) {
    const auth = req.headers['authorization'] || ''
    if (auth !== `Bearer ${METRICS_TOKEN}`) {
      res.writeHead(401, {
        'Content-Type': 'application/json',
        'WWW-Authenticate': 'Bearer',
        ...SECURITY_HEADERS,
      })
      res.end(JSON.stringify({ error: 'Unauthorized' }))
      return
    }
  }

  // Metrics endpoint
  if (url.pathname === '/metrics') {
    const metrics = await getLocalMetrics(utils)
    res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS })
    res.end(JSON.stringify(metrics))
  }
  // Health endpoint
  else if (url.pathname === '/health') {
    const lhb = Date.now() - utils.status.consumer.heartbeat
    res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS })
    res.end(
      JSON.stringify({
        status: 'healthy',
        consumer: {
          ...utils.status.consumer,
          last_heartbeat: lhb ? lhb : -1,
        },
        producer: utils.status.producer,
      })
    )
  }
  // Consolidated metrics endpoint (consolidated for all instances/threads)
  else if (url.pathname === '/metrics/all') {
    const metrics = await getAllMetrics(utils)
    res.writeHead(200, { 'Content-Type': 'application/json', ...SECURITY_HEADERS })
    res.end(JSON.stringify(metrics))
  }
  // 404 for everything else
  else {
    res.writeHead(404, { 'Content-Type': 'text/plain', ...SECURITY_HEADERS })
    res.end('Not Found')
  }
}

/*
 * Gets the local metrics (this thread)
 *
 * @return {object} metrics - The local metrics
 */
async function getLocalMetrics() {
  const pm2 = await getPM2Stats()

  return { counters, pm2, instance }
}

/*
 * Grabs the output of `pm2 jlist` and parse it
 * This gives us metrics of the process.
 *
 * @return {object} metrics - The pm2 metrics
 */
async function getPM2Stats() {
  let processes
  let proc
  // Grab the list of processes
  try {
    const { stdout } = await execAsync('pm2 jlist')
    processes = JSON.parse(stdout)
  } catch (err) {
    log.debug(err, 'Failed to load PM2 processes')
    return null
  }

  // Find our instance/thread
  try {
    proc = processes.find((p) => p.pm2_env.pm_id === instance.id)
  } catch (err) {
    log.debug(err, 'Failed to parse PM2 processes')
    return null
  }

  if (!proc) return null

  return {
    status: proc.pm2_env.status,
    restarts: proc.pm2_env.restart_time,
    uptime: Date.now() - proc.pm2_env.pm_uptime,
    memory: proc.monit.memory,
    cpu: proc.monit.cpu,
    pid: proc.pid,
    version: proc.pm2_env.version,
    unstableRestarts: proc.pm2_env.unstable_restarts || 0,
    // Extract PM2's built-in metrics
    heapUsed: parseFloat(proc.pm2_env.axm_monitor['Used Heap Size']?.value || 0),
    heapTotal: parseFloat(proc.pm2_env.axm_monitor['Heap Size']?.value || 0),
    heapUsage: proc.pm2_env.axm_monitor['Heap Usage']?.value || 0,
    eventLoopLatency: parseFloat(proc.pm2_env.axm_monitor['Event Loop Latency']?.value || 0),
    eventLoopLatencyP95: parseFloat(proc.pm2_env.axm_monitor['Event Loop Latency p95']?.value || 0),
    activeHandles: proc.pm2_env.axm_monitor['Active handles']?.value || 0,
    activeRequests: proc.pm2_env.axm_monitor['Active requests']?.value || 0,
    httpReqPerMin: proc.pm2_env.axm_monitor['HTTP']?.value || 0,
    httpLatencyP95: proc.pm2_env.axm_monitor['HTTP P95 Latency']?.value || 0,
    httpLatencyMean: proc.pm2_env.axm_monitor['HTTP Mean Latency']?.value || 0,
  }
}

/*
 * It's easier to allow people to fetch metrics for all
 * threads/instances from a single endpoint, rather than
 * having to combine them themselves.
 * So this function connects to the metrics listener for
 * threads that are not this one.
 *
 * @param {number} instanceId - The id of the instance to target
 * @param {object} utils - The utils helper object
 * @return {object} metrics - The metrics of that instance
 */
async function getRemoteMetrics(instanceId, utils) {
  let result
  try {
    result = await axios.get(
      `http://localhost:${(utils.config?.tap?.metricsPort || 9666) + instanceId}/metrics`,
      { timeout: 3000 }
    )
    if (result.data?.pm2) return result.data
  } catch (err) {
    log.warn(err, `Failed to load metrics from tap instance ${instanceId}`)
  }

  return false
}

/*
 * Aggregate metrics from all instances
 *
 * @param {number} instanceId - The id of the instance to target
 * @param {object} utils - The utils helper object
 * @return {object} metrics - The metrics of that instance
 */
async function getAllMetrics(utils) {
  const metrics = { instance, instances: {} }
  for (let i = 0; i < instance.count; i++)
    metrics.instances[i] =
      i === instance.id ? await getLocalMetrics() : await getRemoteMetrics(i, utils)

  return metrics
}

/*
 * Heartbeat happens every 3 seconds. We use this to check lag
 * although doing so every 3 seconds would be a bit much, so
 * instead we do it ever 30s.
 *
 * Using this lifecycle event prevents us from having to run
 * an interval for this.
 *
 * @param {object} utils - The utils object
 */
export async function consumerHeartbeatHandler(utils) {
  const now = Date.now()
  utils.status.consumer.heartbeat = now
  if (now - (counters.lag?.lastUpdate || 0) < 30000) return false

  // Load topics from counters
  const topics = Object.keys(counters.topics || {})

  try {
    const admin = utils.kafkaClient.admin()
    await admin.connect()

    const groupId = utils.config.kafka.clientId
    let totalLag = 0
    const lagByTopic = {}

    for (const topic of topics) {
      try {
        // Get consumer's current offsets
        const consumerOffsets = await admin.fetchOffsets({
          groupId,
          topics: [topic],
        })

        // Get latest offsets for the topic
        const topicOffsets = await admin.fetchTopicOffsets(topic)

        // Calculate lag per partition
        let topicLag = 0
        for (const partition of consumerOffsets[0]?.partitions || []) {
          const partitionId = partition.partition
          const consumerOffset = BigInt(partition.offset)

          const latestOffset = topicOffsets.find((p) => p.partition === partitionId)
          if (latestOffset) {
            const lag = Number(BigInt(latestOffset.high) - consumerOffset)
            topicLag += lag
          }
        }

        lagByTopic[topic] = topicLag
        totalLag += topicLag
      } catch (err) {
        log.debug(`Could not fetch lag for topic ${topic}: ${err.message}`)
        lagByTopic[topic] = -1 // Indicate error
      }
    }

    await admin.disconnect()

    counters.lag = {
      total: totalLag,
      topics: lagByTopic,
      lastUpdate: now,
    }
  } catch (err) {
    log.warn(err, 'Error fetching consumer lag')
    return null
  }
}
