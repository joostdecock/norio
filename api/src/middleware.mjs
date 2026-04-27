import process from 'node:process'
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { roles, hiddenRoles, internalRoles } from '#config/roles'
import pinoHttp from 'pino-http'
import { log, utils } from './lib/utils.mjs'
import { accessLog } from './lib/logger.mjs'
import { currentRole, currentProvider, currentUser, isRoleAvailable } from './rbac.mjs'
import sessionMiddleware from 'express-session'
import { rateLimit } from 'express-rate-limit'
import { idps } from './idps/index.mjs'

/*
 * Generate a cryptographically-random session secret at startup.
 * OIDC sessions are short-lived and do not need to survive restarts.
 * For clustered deployments, set MORIO_SESSION_SECRET in the environment
 * to share a secret across nodes.
 */
const sessionSecret = process.env.MORIO_SESSION_SECRET || randomBytes(32).toString('hex')

export const session = sessionMiddleware({
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { secure: true, httpOnly: true, sameSite: 'lax' },
})

export const limits = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 10000, // Limit each IP to 10000 requests per window
  standardHeaders: 'draft-7', // https://datatracker.ietf.org/doc/html/draft-ietf-httpapi-ratelimit-headers-07
  legacyHeaders: false,
  message: {
    title: 'Rate limit exceeded',
    detail: 'You have made too many requests. Please try again later.',
  },
})

/*
 * Stricter rate limit for authentication endpoints to limit brute-force attacks.
 */
export const authLimits = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 30, // 30 login attempts per IP per 15-minute window
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    title: 'Rate limit exceeded',
    detail: 'Too many authentication attempts. Please try again later.',
  },
})

/*
 * List of routes allowed in ephemeral mode
 */
const ephemeralRoutes = [
  'GET:/status',
  'GET:/up',
  'POST:/setup',
  'PATCH:/setup',
  'POST:/preseed',
  'GET:/reload',
  'GET:/info',
  'POST:/cluster/join',
  'POST:/validate/settings',
  'POST:/validate/preseed',
  'POST:/validate/subca',
  'DELETE:/setup',
]

/*
 * Internal pre-auth route used by Traefik
 */
const internalRoutes = ['GET:/auth']

/*
 * List of routes allowed while reloading
 */
const reloadRoutes = ['GET:/status', 'GET:/up', 'GET:/info', 'GET:/reload']

/*
 * All routes that we allow
 */
const allowed = [
  ...internalRoutes,
  ...ephemeralRoutes,
  /*
   * Add them all again but with a trailing slash this time
   * This will avoid head-scratching and support calls
   */
  ...internalRoutes.map((url) => `${url}/`),
  ...ephemeralRoutes.map((url) => `${url}/`),
]

/*
 * Middleware to handle endpoints that are not available
 * in ephemeral mode or while resolving the configuration
 */
export function guardRoutes(req, res, next) {
  /*
   * Run the check and return an error if it's not allowed
   */
  if (
    utils.isEphemeral() &&
    req.url.slice(0, 10) !== '/coverage/' &&
    req.url.slice(0, 5) !== '/docs' &&
    !allowed.includes(`${req.method}:${req.url}`)
  ) {
    log.debug(`Prohibited in ephemeral state: ${req.method} ${req.url}`)
    return utils.sendErrorResponse(res, 'morio.api.ephemeral.prohibited', req.url)
  }

  /*
   * Map list of ephemeral routes to inject the prefix
   */
  if (!utils.isConfigResolved() && !reloadRoutes.includes(`${req.method}:${req.url}`)) {
    log.debug(`Prohibited in reloading state: ${req.method} ${req.url}`)
    return utils.sendErrorResponse(res, 'morio.api.reloading.prohibited', req.url)
  }

  /*
   * Log requests, except the internal /auth check
   */
  if (req.url !== '/auth') log.debug(`${req.method} ${req.url}`)

  /*
   * Looks good, call next to continue processing the request
   */
  next()
}

/*
 * Middleware to require a certain role for an endpoint
 */
function requireRole(req, res, next, role) {
  const realRole = currentRole(req)
  if (realRole) {
    const isOk = role === realRole || isRoleAvailable(realRole, role)
    if (isOk) return next()
  }
  return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
}

const internalRoleAccess = {
  customToken: async (req, res, next) => {
    /*
     * This requires API key authentication
     * FIXME: We have similar logic in the auth controller. We should DRY this.
     */
    if (req.headers.authorization && req.headers.authorization.includes('Basic ')) {
      const [api_key, ...authRest] = Buffer.from(
        req.headers.authorization.split('Basic ')[1].trim(),
        'base64'
      )
        .toString('utf-8')
        .split(':')
      const api_key_secret = authRest.join(':')
      // We do not allow MRT here, only API keys
      if (api_key !== 'root') {
        const idpResult = await idps.apikey('apikey', { api_key, api_key_secret })
        // We only allow the 'customToken' role here
        if (
          Array.isArray(idpResult) &&
          idpResult[0] === true &&
          idpResult[1]?.role === 'customToken'
        ) {
          return next()
        }
      }
    }

    return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
  },
}

/*
 * Middleware to require a certain (internal) role for an internal endpoint
 *
 * Since these internal routes are very specific, each role has its own logic.
 */
function requireInternalRole(req, res, next, role) {
  if (typeof internalRoleAccess[role] === 'function')
    return internalRoleAccess[role](req, res, next)
  return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
}

/*
 * Middleware to ensure either ABAC or RBAC allows this request
 *
 * SECURITY NOTE: This middleware trusts the `x-morio-access-policy` and
 * `x-morio-role`/`x-morio-user`/`x-morio-provider` headers, which are set
 * by the forwardAuth service (/auth endpoint) and forwarded by Traefik.
 *
 * It is critical that Traefik is configured to STRIP these headers from
 * incoming client requests (authRequestHeaders) so that clients cannot
 * inject their own values to bypass authentication.
 *
 * It is also important to understand that request from inside the docker
 * network can fake these headers. So do not use this for internal requests
 * instead use verifyInternalAccess for those.
 */
function verifyAccess(req, res, next, role) {
  if (req.headers['x-morio-access-policy'] === 'allow') return next()
  else return requireRole(req, res, next, role)
}

function verifyInternalAccess(req, res, next, role) {
  return requireInternalRole(req, res, next, role)
}

/*
 * Helper ABAC middleware (falls back to RBAC)
 */
export const abac = {}
for (const role of [...roles, ...hiddenRoles])
  abac[role] = (req, res, next) => verifyAccess(req, res, next, role)
for (const role of internalRoles)
  abac[role] = (req, res, next) => verifyInternalAccess(req, res, next, role)

/*
 * Add custom middleware to load roles from header
 */
export function addRbacHeaders(req, res, next) {
  /*
   * Attach forwardAuth headers to req.morio
   */
  req.morio = {
    roles: req.headers['x-morio-roles']
      ? req.headers['x-morio-roles'].split(',').map((role) => role.trim())
      : [],
    user: currentUser(req),
    provider: currentProvider(req),
  }
  next()
}

/**
 * Access logging middleware
 */
export const logRequests = pinoHttp({
  logger: accessLog,
  // Suppress noisy paths
  autoLogging: {
    ignore: (req) => ['/status', '/auth', '/up'].includes(req.url),
  },
  // Redact sensitive headers
  redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers.set-cookie'],
  // Map HTTP status to log level
  customLogLevel: (req, res, err) => {
    if (res.statusCode >= 500 || err) return 'error'
    if (res.statusCode >= 400) return 'warn'
    return 'info'
  },
})
