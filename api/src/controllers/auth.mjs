import { log, utils } from '../lib/utils.mjs'
import { authLog } from '../lib/logger.mjs'
import { generateJwt, randomString } from '#shared/crypto'
import jwt from 'jsonwebtoken'
import { idps } from '../idps/index.mjs'
import { availableRoles, isRoleAvailable } from '../rbac.mjs'
import { checkAccessPolicy } from '../abac.mjs'
import { oidcCallbackHandler } from '../idps/oidc.mjs'
import { isInSubnet } from 'is-in-subnet'
import { Buffer } from 'node:buffer'
import { loadAccount } from '../lib/account.mjs'
import { loadApikey } from '../lib/apikey.mjs'

/**
 * List of allowListed URLs that do not require authentication
 */
const allowedUrisBase = [
  `/activate-account`,
  `/activate-mfa`,
  `/api/version`,
  `/ca/certificates`,
  `/clients/join`,
  `/cluster/join`,
  `/idps`,
  `/info/`,
  `/info`,
  `/jwks`,
  '/limits',
  '/limits/',
  `/login`,
  `/login-form`,
  `/preseed`,
  `/pubkey`,
  `/pubkey.pem`,
  `/setup`,
  `/status`,
  `/up`,
  `/validate/settings`,
  `/validate/subca`,
]

const blockedUris = [
  '/reload', // Used internally by core
  '/token/custom', // Only available internally
  '/token/ccdbauth', // Only available internally
]

/*
 * Add them all again but with a trailing slash this time
 * This will avoid head-scratching and support calls
 */
const allowedUris = [...allowedUrisBase, ...allowedUrisBase.map((url) => url + '/')]

/**
 * List of allowListed URL patterns do not require authentication
 * Each is/can be a regex
 */
const allowedUriPatterns = [/^\/downloads/, /^\/docs/, /^\/coverage/, /^\/callback\/oidc\/.*/]

/**
 * Returns the current token epoch as a JWT claim object.
 * Returns an empty object when the KV store is not yet available (e.g. ephemeral mode)
 * so that JWT issuance never fails due to a missing epoch.
 */
async function epochClaim() {
  if (!utils.kv) return {}
  const epoch = await utils.getTokenEpoch()
  return epoch ? { epoch } : {}
}

/**
 * This auth controller handles authentication in Morio
 *
 * @returns {object} Controller - The auth controller object
 */
export function Controller() {}

/*
 * OIDC Callback hander is provided by the OIDC IDP
 */
Controller.prototype.oidcCallback = oidcCallbackHandler

/*
 * Helper function to set the context headers
 */
function withContextHeaders(res, context) {
  return res
    .set('X-Morio-Role', context.authentication?.role)
    .set('X-Morio-User', context.authentication?.user)
    .set('X-Morio-Provider', context.authentication?.provider)
}

/*
 * Helper object for various ways to block the request
 */
const block = {
  uriIsMissing: (req, res, context) => {
    authLog.warn(
      { allowed: false, reason: 'missing.uri', context },
      `Access denied - Failed to extract URI from headers`
    )
    return utils.sendErrorResponse(res, 'morio.api.rbac.denied', context.url)
  },
  uriIsBlockListed: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: 'blocked.uri', context },
      `Access denied - URI is block-listed`
    )
    return utils.sendErrorResponse(res, 'morio.api.404', context.url)
  },
  ephemeralMode: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: 'blocked.ephemeral', context },
      `Access denied - URI is not allowed in ephemeral mode`
    )
    return utils.sendErrorResponse(res, 'morio.api.ephemeral.prohibited', context.url)
  },
  abac: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: 'abac.policy.allow', context },
      `Access denied - ABAC access policy denies this request`
    )
    return res.status(200).end()
  },
  redirect: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: `rbac.${context.service}.deny`, context },
      `Access denied - Redirecting`
    )
    return res.redirect(redirectPath(req, `/login/?par=${req.headers['x-forwarded-uri'] || '/'}`))
  },
  service: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: `rbac.${context.service}.deny`, context },
      `Access denied - ${context.service} access requires higher role`
    )
    return res.redirect(`/`)
  },
  final: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: `rbac.deny.final`, context },
      `Access denied - Default final deny`
    )
    const error =
      context.authentication.type === 'bearer'
        ? 'morio.api.authentication.required'
        : 'morio.api.rbac.denied'
    return utils.sendErrorResponse(res, error, context.url)
  },
}
const allow = {
  uriIsAllowListed: (req, res, context) => {
    authLog.info(
      {
        allowed: true,
        reason: 'allowed.uri',
        context,
      },
      `Access granted - URI is allow-listed`
    )
    return withContextHeaders(res, context).status(200).send().end()
  },
  uriPatternIsAllowListed: (req, res, context) => {
    authLog.info(
      {
        allowed: true,
        reason: 'allowed.uri.pattern',
        context,
      },
      `Access granted - URI pattern is allow-listed`
    )
    return withContextHeaders(res, context).status(200).send().end()
  },
  abac: (req, res, context) => {
    authLog.info(
      { allowed: false, reason: 'abac.policy.deny', context },
      `Access granted - ABAC access policy allows this request`
    )
    return withContextHeaders(res, context).status(200).send().end()
  },
  rbac: (req, res, context) => {
    authLog.info(
      { true: false, reason: 'rbac.allow', context },
      `Access granted - RBAC allows this request in the auth stage`
    )
    return withContextHeaders(res, context).status(200).end()
  },
  internalService: (req, res, context) => {
    authLog.info(
      { allowed: true, reason: `rbac.${context.service}.allow.internal`, context },
      `Access granted - ${context.service} access from local docker network`
    )
    return withContextHeaders(res, context).status(200).end()
  },
}

/**
 * Authenticate
 *
 * This handles all authentication in Morio going through the
 * Traefik proxy. Which means all HTTP-based authentication.
 * Only direct connections to the Kafka API use mTLS for Auth.
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.authenticate = async function (req, res) {
  // Compile request context
  const context = await createRequestContextForAccessPolicy(req)

  // Quick URI-based checks
  if (!context.uri) return block.uriIsMissing(req, res, context)
  if (blockedUris.includes(context.uri)) return block.uriIsBlockListed(req, res, context)
  if (allowedUris.includes(context.uri)) return allow.uriIsAllowListed(req, res, context)
  for (const regex of allowedUriPatterns) {
    if (context.uri.match(regex)) return allow.uriPatternIsAllowListed(req, res, context)
  }

  //Don't bother in ephemeral mode
  if (utils.isEphemeral()) return block.ephemeralMode(req, res, context)

  /*
   * At this point, we have gathered all info required to evaluate the access policy
   * If the access policy explicitly allows or denies this request, we return here
   * If it returns null, we fall back to the default role-based access
   */
  // Authentication context expects everything to be top-level
  const authContext = { ...context, ...(context.authentication || {}) }
  if (authContext.authentication) delete authContext.authentication
  const policyResult = checkAccessPolicy(authContext, utils.getSettings('access', false))
  if (Array.isArray(policyResult)) {
    context.abac = { rule: policyResult[1] }
    if (policyResult[0] === true) {
      // Let API know that this request was approved by the access policy
      res.set('X-Morio-Access-Policy', 'allow')
      context.abac.allow = true
      return allow.abac(req, res, context)
    } else if (policyResult[0] === false) {
      // Let API know that this request was denied by the access policy
      res.set('X-Morio-Access-Policy', 'deny')
      context.abac.deny = true
      return block.abac(req, res, context)
    }
  }

  /*
   * No access policy in place, let's continue with RBAC.
   * Do we have an authentication payload and know what service it is?
   */
  if (context.authentication?.valid && context.service) {
    /*
     * Node-Red needs to be shielded from all but operator and up roles
     * Since this is not an API, rather than return JSON, we redirect to an error page
     * However, imcoming webhooks are allowed for all users
     */
    if (context.service === 'eda') {
      if (
        context.uri.slice(0, 14) === '/eda/webhooks/' ||
        isRoleAvailable(context.role, 'operator')
      )
        return allow.rbac(req, res, context)
      else return block.redirect(req, res, context)
    }
    /*
     * These services are shielded from all but operator and up roles
     * but of course you can override that with an access policy.
     */
    if (['console', 'snmpproxy', 'rpadmin', 'rpproxy', 'watcher'].includes(context.service)) {
      if (isRoleAvailable(context.role, 'operator')) return allow.rbac(req, res, context)
      else return block.service(req, res, context)
    }
    // Allow API access to anyone (as it does its own access control)
    if (context.service === 'api') return allow.rbac(req, res, context)

    // Allow dashboard access to any role
    if (context.role && context.service === 'dashboard') return allow.rbac(req, res, context)
  }

  /*
   * Not authenticated. We may still want to handle this in a service-specific way
   */
  if (!context.authentication?.valid) {
    /*
     * The RedPanda console will make internal connections to the RedPanda Admin API
     * (rpadmin). We need to ensure these will work, or the console will not work
     * properly. However, since these are triggered by JavaScript inside the console.
     * we connaot control the request, so we need to make sure it comes from the inernal
     * Docker network instead.
     */
    if (context.service === 'rpadmin' && context.internal)
      return allow.internalService(req, res, context)

    if (['console', 'eda'].includes(context.service)) return block.redirect(req, res, context)
  }

  /*
   * If we end up here, it is either a bare request
   * with no token, no headers, no nothing. Or we do not know how to
   * handle this request. In both cases, access will be denied.
   * For a bare request, we send 401, other cases get 403.
   */
  return block.final(req, res, context)
}

async function createRequestContextForAccessPolicy(req) {
  const ip = utils.getIpFromRequest(req)
  const context = {
    ip,
    internal: isInSubnet(ip, utils.getPreset('MORIO_NETWORK_SUBNET')),
    uri: req.headers['x-forwarded-uri'],
    url: req.headers['x-replaced-path'] || req.headers['x-forwarded-uri'],
    method: req.headers['x-forwarded-method'],
    // We'll use this to keep track of the authentication
    authentication: {
      valid: false,
    },
  }
  if (req.headers['x-morio-service']) context.service = req.headers['x-morio-service']
  if (req.headers['x-real-ip']) context.ip = req.headers['x-real-ip']

  /*
   * Is there a cookie with a JSON Web Token we can check?
   */
  const cookie = req.cookies?.morio
  if (cookie) {
    const valid = await verifyToken(cookie)
    if (valid) context.authentication = { ...valid, type: 'cookie', valid: true }
    else context.authentication = { type: 'cookie', valid: false }
  }

  /*
   * If the JWT is not in the cookie, check the Authorization header
   */
  if (
    !context.authentication?.valid &&
    req.headers.authorization &&
    req.headers.authorization.includes('Bearer ')
  ) {
    const bearer = await verifyToken(req.headers.authorization.split('Bearer ')[1].trim())
    if (bearer) context.authentication = { ...bearer, type: 'bearer', valid: true }
    else context.authentication = { type: 'bearer', valid: false }
  }

  /*
   * Is it perhaps a request without a token but with credentials?
   */
  if (
    !context.authentication?.valid &&
    req.headers.authorization &&
    req.headers.authorization.includes('Basic ')
  ) {
    const [credKey, ...credRest] = Buffer.from(
      req.headers.authorization.split('Basic ')[1].trim(),
      'base64'
    )
      .toString('utf-8')
      .split(':')
    const credSecret = credRest.join(':')
    const idpResult =
      credKey === 'root'
        ? await idps.mrt('mrt', { role: 'root', mrt: credSecret })
        : await idps.apikey('apikey', { api_key: credKey, api_key_secret: credSecret })
    if (Array.isArray(idpResult) && idpResult[0] === true)
      context.authentication = { ...idpResult[1], type: 'bearer', valid: true }
    else context.authentication = { ...idpResult[1], type: 'bearer', valid: false }
  }

  return context
}

/**
 * Login
 *
 * This handles user logins from a varaity of IDPs
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 * @param {bool} form - True of it is a full page form request
 */
Controller.prototype.login = async function (req, res, form = false) {
  /*
   * Validate high-level input against schema
   */
  const [valid1, err1] = await utils.validate(
    `req.auth.login${form === true ? '-form' : ''}`,
    req.body
  )

  if (!valid1)
    return utils.sendErrorResponse(res, 'morio.api.schema.violation', req.url, {
      schema_violation: err1.message,
    })

  /*
   * Store the provider ID for reuse
   */
  const providerId = valid1.provider

  /*
   * The mrt, local, and apikey provider types cannot be instantiated
   * more than once. If anything, doing so would open up a bag of bugs.
   * So when the ID is one of those, we lock the provider type.
   *
   * This is in contrast with other providers such as ldap, where the user
   * can setup different providers (with their unique ID) that will all
   * be of type 'ldap'.
   */
  const providerType = ['mrt', 'local', 'apikey'].includes(providerId)
    ? providerId
    : utils.getSettings(['iam', 'providers', providerId, 'provider'], false)

  /*
   * Verify the provider ID is valid
   * and that we have a provider method to handle the request
   */
  if (!providerId || !providerType || typeof idps[providerType] !== 'function')
    return utils.sendErrorResponse(res, 'morio.api.idp.unknown', req.url)

  /*
   * Validate identity provider input against schema (provider specific)
   */
  const [valid2, err2] = await utils.validate(`req.auth.login.${providerType}`, req.body)
  if (!valid2) {
    return utils.sendErrorResponse(res, 'morio.api.schema.violation', req.url, {
      schema_violation: err2.message,
    })
  }

  /*
   * oidc provider cannot be handled in a single request
   * instead it will trigger a redirect
   */
  if (providerType === 'oidc') return idps[providerType](providerId, req, res)

  /*
   * Looks good, hand over to provider
   */
  const idpResult = await idps[providerType](providerId, req.body.data, req, res)
  if (!Array.isArray(idpResult))
    return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)

  /*
   * Deconstruct whether it worked
   */
  const [success, data, extraData = {}] = idpResult

  /*
   * If authentication failed, return here
   */
  if (!success)
    return utils.sendErrorResponse(
      res,
      typeof data === 'string' ? data : 'morio.api.authentication.required',
      req.url,
      extraData
    )

  /*
   * Looks good, generate JSON Web Token
   */
  const jwt = await generateJwt({
    data: {
      ...data,
      provider: req.body.provider,
      node: utils.getNodeUuid(),
      cluster: utils.getClusterUuid(),
      ...(await epochClaim()),
    },
    key: utils.getKeys().private,
    passphrase: utils.getKeys().unseal,
    options: {
      expiresIn: utils.getPreset('MORIO_API_JWT_EXPIRY'),
    },
  })

  /*
   * Set cookie with JWT, then return
   */
  res.cookie('morio', jwt, {
    path: '/',
    maxAge: 3600000,
    secure: true,
    sameSite: 'Strict',
    httpOnly: true,
  })

  return res.send({ jwt, data })
}

/**
 * Logout
 *
 * This handles user logout
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.logout = async function (req, res) {
  /*
   * Clear the cookie, and return
   */
  return res.clearCookie('morio').status(200).send()
}

/**
 * Renew token
 *
 * This renews a token (that is not expired yet)
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.renewToken = async function (req, res) {
  /*
   * Keep track of the token payload
   */
  let payload = false

  /*
   * Is there a cookie with a JSON Web Token we can check?
   */
  const token = req.cookies?.morio
  if (token) {
    const valid = await verifyToken(token)
    if (valid) payload = valid
  }

  /*
   * If the JWT is not in the cookie, check the Authorization header
   */
  if (!payload && req.headers.authorization && req.headers.authorization.includes('Bearer ')) {
    const valid = await verifyToken(req.headers.authorization.split('Bearer ')[1].trim())
    if (valid) payload = valid
  }

  /*
   * If we found a token, verify its there a cookie with a JSON Web Token we can check?
   */
  if (payload) {
    /*
     * Re-validate the underlying account/key before issuing a fresh token.
     * This ensures that disabling an account or expiring an API key takes
     * effect at renewal time even if the old token has not expired yet.
     */
    if (payload.provider === 'local') {
      const username = payload.user.split('.').slice(1).join('.')
      const account = await loadAccount('local', username)
      if (!account || account.status !== 'active')
        return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
    } else if (payload.provider === 'apikey') {
      const keyId = payload.user.split('.').slice(1).join('.')
      const key = await loadApikey(keyId)
      if (
        !key ||
        key.status !== 'active' ||
        (key.expires_at && new Date(key.expires_at) < new Date())
      )
        return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
    }

    /*
     * Generate JSON Web Token
     */
    const jwt = await generateJwt({
      data: {
        user: payload.user,
        role: payload.role,
        available_roles: availableRoles(payload.highest_role),
        highest_role: payload.highest_role,
        provider: payload.provider,
        ...(await epochClaim()),
      },
      key: utils.getKeys().private,
      passphrase: utils.getKeys().unseal,
      options: {
        expiresIn: utils.getPreset('MORIO_API_JWT_EXPIRY'),
      },
    })

    return res.send({ jwt })
  }

  return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
}

/**
 * Who am I?
 *
 * This is a check that helps the UI figure out what user we
 * are dealing with, but can also be used to check the auth status
 * of a user.
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.whoami = async function (req, res) {
  /*
   * Is there a cookie with a JSON Web Token we can check?
   */
  const token = req.cookies?.morio
  if (token) {
    const payload = await verifyToken(token)
    if (payload) return res.send(payload).end()
  }

  /*
   * If the JWT is not in the cookie, check the Authorization header for a Bearer token
   */
  if (req.headers.authorization && req.headers.authorization.includes('Bearer ')) {
    const payload = await verifyToken(req.headers.authorization.split('Bearer ')[1].trim())
    if (payload) return res.send(payload).end()
  }

  /*
   * If there's no Bearer token, check the Authorization header for Basic auth
   */
  if (req.headers.authorization && req.headers.authorization.includes('Basic ')) {
    const [credKey, ...credRest] = Buffer.from(
      req.headers.authorization.split('Basic ')[1].trim(),
      'base64'
    )
      .toString('utf-8')
      .split(':')
    const credSecret = credRest.join(':')
    const idpResult =
      credKey === 'root'
        ? await idps.mrt('mrt', { role: 'root', mrt: credSecret })
        : await idps.apikey('apikey', { api_key: credKey, api_key_secret: credSecret })
    if (idpResult && idpResult[0] === true) return res.send(idpResult[1]).end()
  }

  return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)
}

/**
 * Authenticate for the ccdb entrypoint on Traefik
 *
 * This handles authentication for cross-cluster database
 * connections. These go through a dedicated entrypoint in
 * Traefik because they are not accessible to regular users.
 * These requests come with a JWT that we verify here.
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.authenticateCcdb = async function (req, res) {
  /*
   * These requests come with a JWT that we check
   */
  if (!req.headers.authorization || !req.headers.authorization.includes('Bearer '))
    return utils.sendErrorResponse(res, 'morio.ccdb.authentication.required', req.url)

  const valid = await verifyToken(req.headers.authorization.split('Bearer ')[1].trim())

  if (
    valid &&
    valid.user === 'ccdb' &&
    valid.role === 'ccdb' &&
    valid.cluster === utils.getClusterUuid()
  ) {
    /*
     * This is a legit cross-cluster Database connection
     */
    return res
      .set('X-Morio-Role', valid.role)
      .set('X-Morio-User', valid.user)
      .set('X-Morio-Provider', 'ccdb')
      .status(200)
      .end()
  }

  /*
   * Whatever this is, we do not allow it
   */
  return utils.sendErrorResponse(res, 'morio.ccdb.authentication.required', req.url)
}

/**
 * Create JWT for CCDB connection
 *
 * This generates a JWT for cross-cluster database
 * connections. These go through a dedicated entrypoint in
 * Traefik because they are not accessible to regular users.
 * These requests come with a JWT that we generate here.
 *
 * This endpoint is only accessible over the internal Docker network.
 * In addition, we  restrict this to EdA containers, because
 * this endpoint is created for the NodeRED storage plugin
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.getCcdbToken = async function (req, res) {
  /*
   * Grab the IP address from the request
   */
  const ip = utils.getIpFromRequest(req)
  /*
   * Based on the source IP, fetch the service name from core
   */
  const ipResult = await utils.coreClient.get(`/service-ip/${ip}`)
  /*
   * Now check for:
   * - Response status = 200
   * - Response includes and ip
   * - Response includes a service name
   * If any of these fail, return 403
   */
  if (ipResult[0] !== 200 || !ipResult[1].ip || !ipResult[1].name) {
    return utils.sendErrorResponse(res, 'morio.api.ccdb.token.forbidden', req.url)
  }

  /*
   * Looks good, generate the token and return it
   */
  const jwt = await generateJwt({
    data: {
      user: 'ccdb',
      role: 'ccdb',
      node: utils.getNodeUuid(),
      cluster: utils.getClusterUuid(),
      ...(await epochClaim()),
    },
    key: utils.getKeys().private,
    passphrase: utils.getKeys().unseal,
    options: {
      /*
       * If this token expires, EdA will break.
       * Here we set 6 hours for the expiry, and in the
       * morio storage plugin for node-red, we refresh every 5 hours
       */
      expiresIn: '6h',
    },
  })

  return res.send({ jwt })
}

/**
 * Create a custom JWT (for EdA)
 *
 * This generates a JWT on-demand.
 * This is useful for authenticating to systems that trust Morio.
 * This was added so you can re-use the Morio integration with
 * Hashicorp Vault (or OpenBao) from within the EdA service, but the
 * same principle can be used to authenticate to other services.
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.getCustomToken = async function (req, res) {
  /*
   * Require Basic auth with an API key.
   * Bearer JWT tokens and the MRT root token are explicitly rejected
   * Note that only a dedicated API key (service account) may call this endpoint.
   */
  if (!req.headers.authorization || !req.headers.authorization.startsWith('Basic '))
    return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)

  const [credKey, ...credRest] = Buffer.from(req.headers.authorization.slice(6).trim(), 'base64')
    .toString('utf-8')
    .split(':')
  const credSecret = credRest.join(':')

  // Reject root/MRT as only API keys are accepted here
  if (!credKey || credKey === 'root' || !credSecret)
    return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)

  const apikeyResult = await idps.apikey('apikey', { api_key: credKey, api_key_secret: credSecret })
  if (!Array.isArray(apikeyResult) || apikeyResult[0] !== true)
    return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)

  /*
   * Validate the request body - only allow known safe fields
   * to prevent arbitrary claims from being injected into the JWT.
   */
  const allowedBodyFields = ['aud', 'sub', 'scope']
  const body = {}
  for (const field of allowedBodyFields) {
    if (req.body?.[field] !== undefined) {
      if (typeof req.body[field] !== 'string' || req.body[field].length > 255)
        return utils.sendErrorResponse(res, 'morio.api.schema.violation', req.url, {
          schema_violation: `Field "${field}" must be a string of at most 255 characters`,
        })
      body[field] = req.body[field]
    }
  }

  /*
   * We record the requesting IP in the token so Vault policies can
   * differentiate between EdA instances when multiple are running.
   */
  const ip = utils.getIpFromRequest(req)
  const container = { container_ip: ip }

  /*
   * Based on the source IP, fetch the service name from core
   */
  const ipResult = await utils.coreClient.get(`/service-ip/${ip}`)
  if (ipResult[0] === 200 && ipResult[1].ip && ipResult[1].name) {
    container.container_name = ipResult[1].name
    if (ipResult[1].instance)
      container.container_morio_service = `${ipResult[1].service}-${ipResult[1].instance}`
    else if (ipResult[1].service) container.container_morio_service = ipResult[1].service
  } else return utils.sendErrorResponse(res, 'morio.api.authentication.required', req.url)

  // Prepare JWT - only include validated body fields, never let user override system fields
  const data = {
    user: 'eda',
    role: 'eda',
    api_key: credKey,
    node: utils.getNodeUuid(),
    cluster: utils.getClusterUuid(),
    ...(await epochClaim()),
    ...container,
  }
  if (body.sub) data.sub = body.sub
  if (body.scope) data.scope = body.scope
  const options = {
    /*
     * If this token expires, EdA will break.
     * It is renewed at each init() command, so in priciple this
     * should not be a problem. But let's make it longer than the
     * default 4h anyway
     */
    expiresIn: '24h',
  }
  if (body.aud) {
    // Custom audience, move to options
    options.audience = body.aud
  }

  const jwt = await generateJwt({
    data,
    key: utils.getKeys().private,
    passphrase: utils.getKeys().unseal,
    options,
  })

  return res.send({ jwt })
}

/**
 * Helper method to verify the token
 *
 * @param {object} token - The token to verify
 */
export const verifyToken = async (token) => {
  if (!token || typeof token !== 'string' || token.length < 24) return false
  const publicKey = utils.getKeys()?.public
  if (!publicKey) return false

  const payload = await new Promise((resolve) =>
    jwt.verify(
      token,
      publicKey.trim(),
      // Explicitly whitelist RS256 to prevent algorithm-confusion attacks
      { algorithms: ['RS256'] },
      (err, payload) => {
        if (err) {
          // TokenExpiredError is fine, anything else is worth logging
          if (err.name === 'TokenExpiredError') log.debug(`JWT rejected: ${err.message}`)
          else log.warn(`JWT verification failed: ${err.message}`)
        }
        return resolve(err ? false : payload)
      }
    )
  )

  if (!payload) return false

  /*
   * Cluster check, ensures we reject tokens issued by a different Morio cluster.
   * The RSA key already makes cross-cluster token replay impossible, but
   * an explicit check here enforces the intent and catches edge cases.
   */
  if (payload.cluster && payload.cluster !== utils.getClusterUuid()) {
    log.warn('JWT rejected: cluster mismatch')
    return false
  }

  /*
   * Epoch check, ensures we reject tokens issued before the last rotation.
   * Only enforced once the KV store is available (so not in ephemeral mode).
   */
  if (utils.kv) {
    const currentEpoch = await utils.getTokenEpoch()
    if (currentEpoch && payload.epoch !== currentEpoch) {
      // TODO: We currently carve out an expection for ccdb traffic
      if (payload.user === 'ccdb' && payload.role === 'ccdb') return payload
      log.warn('JWT rejected: epoch mismatch')
      log.debug(`JWT epoch mismatch: Expected ${currentEpoch} but got ${payload.epoch}`)
      return false
    }
  }

  return payload
}

/**
 * Rotate the token epoch, immediately invalidating all currently issued JWTs.
 *
 * @param {object} req - The request object from Express
 * @param {object} res - The response object from Express
 */
Controller.prototype.rotateTokenEpoch = async function (req, res) {
  const newEpoch = randomString(32)
  await utils.setTokenEpoch(newEpoch)
  log.info('Token epoch rotated: All previously issued JWTs are now invalid')
  return res.status(200).send({ rotated: true })
}

function redirectPath(req, to) {
  const proto = req.headers['x-forwarded-proto']
  const host = req.headers['x-forwarded-host']
  const port = req.headers['x-forwarded-port']
  const uri = encodeURIComponent(req.headers['x-forwarded-uri'] || '')
  return `${proto}://${host}:${port}${to}?uri=${uri}`
}
