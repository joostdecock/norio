import { log, utils } from './lib/utils.mjs'
import { resolveHostAsIp } from '#shared/network'

/*
 * Cache of resolved API container IPs (refreshed on each reload)
 */
let allowedIps = new Set()

/**
 * Refresh the set of IPs that are allowed to call internal-only routes.
 * Called once at startup and again on every reload.
 */
export async function refreshAllowedIps() {
  const prefix = utils.getPreset('MORIO_CONTAINER_PREFIX')
  const aliases = [`${prefix}api.internal`, `${prefix}api`]
  const resolved = new Set()
  for (const alias of aliases) {
    try {
      const ip = await resolveHostAsIp(alias)
      if (ip) resolved.add(ip)
    } catch {
      // DNS not yet available — will be refreshed on next reload
    }
  }
  // Always allow loopback so integration tests and health checks work
  resolved.add('127.0.0.1')
  resolved.add('::1')
  allowedIps = resolved
}

/*
 * List of routes allowed in ephemeral mode
 */
const ephemeralRoutes = [
  'GET:/docs',
  'GET:/status',
  'GET:/config',
  'GET:/reload',
  'POST:/setup',
  'PATCH:/setup',
  'POST:/preseed',
  'POST:/cluster/join',
  'POST:/cluster/heartbeat',
  'POST:/validate/subca',
  'DELETE:/setup',
]

/*
 * List of routes allowed while reconfiguring
 */
const reloadRoutes = ['GET:/status']

/**
 * Middleware that restricts a route to internal Morio services only.
 *
 * Layer 1: Source IP must be the API container (or loopback).
 * Layer 2: After initial bootstrap, X-Morio-Core-Secret must match.
 *
 * /reload is exempt from Layer 2 — it is how the API gets the secret
 * in the first place, so it can only be protected by Layer 1.
 */
export async function internalOnly(req, res, next) {
  const ip = utils.getIpFromRequest(req)
  /*
   * At initial startup, the list of allowed IPs will be emtpy.
   * So, we refresh the list of it is empty
   */
  if (Object.keys(allowedIps).length < 1) await refreshAllowedIps()
  if (!allowedIps.has(ip)) {
    log.warn(`Blocked request to internal-only route ${req.method} ${req.url} from ${ip}`)
    return res.status(403).send({ error: 'Forbidden' }).end()
  }

  /*
   * /reload is protected by IP only (the API uses it to get the bootstrap secret)
   * All other internal-only routes additionally require the bootstrap secret.
   */
  if (req.url !== '/reload' && !utils.validateBootstrapSecret(req)) {
    log.warn(`Blocked request to ${req.method} ${req.url}: missing or invalid bootstrap secret`)
    return res.status(403).send({ error: 'Forbidden' }).end()
  }

  next()
}

/*
 * Middleware to handle endpoints that are not available
 * in ephemeral mode or while resolving the configuration
 */
export function guardRoutes(req, res, next) {
  log.debug(`${req.method} ${req.url}`)
  if (
    utils.isEphemeral() &&
    req.url.slice(0, 5) !== '/docs' &&
    !ephemeralRoutes.includes(`${req.method}:${req.url}`)
  ) {
    log.debug(`Prohibited in ephemeral state: ${req.method} ${req.url}`)
    return utils.sendErrorResponse(res, 'morio.core.ephemeral.prohibited', req.url)
  }

  if (!utils.isConfigResolved() && !reloadRoutes.includes(`${req.method}:${req.url}`)) {
    log.debug(`Prohibited in reloading state: ${req.method} ${req.url}`)
    return utils.sendErrorResponse(res, 'morio.core.reloading.prohibited', req.url)
  }

  next()
}
