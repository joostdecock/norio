import { Controller } from '#controllers/auth'
import { abac, authLimits } from '../middleware.mjs'

const Auth = new Controller()

/**
 * This method adds the authentication endpoints to Express
 *
 * @param {abject} app - The ExpressJS app
 */
export function routes(app) {
  /*
   * Internal authentication route for traefik forwardauth
   */
  app.get(`/auth`, Auth.authenticate)

  /*
   * Internal authentication route for traefik forwardauth on ccdb entrypoint
   */
  app.get(`/ccdbauth`, Auth.authenticateCcdb)

  /*
   * Public authentication / login route (rate-limited)
   */
  app.post(`/login`, authLimits, Auth.login)

  /*
   * Public authentication / login route for form-based authentication (OIDC) (rate-limited)
   */
  app.post(`/login-form`, authLimits, (req, res) => Auth.login(req, res, true))

  /*
   * Refresh token route
   */
  app.get(`/token`, abac.user, Auth.renewToken)

  /*
   * NOTE: /token/ccdbauth is commented out pending verification that it is unused.
   * The shared db client (shared/src/db.mjs) generates its own CCDB JWT directly
   * via generateJwt() rather than calling this endpoint. If something breaks, restore
   * this route and add a subnet check to guard it (it has no authentication middleware).
   */
  // app.get(`/token/ccdbauth`, Auth.getCcdbToken)

  /*
   * Request a custom token (used by EdA).
   * Requires Basic auth with an internal API key using the customToken role.
   * Accessible from within the docker network only.
   */
  app.post(`/token/custom`, Auth.getCustomToken)

  /*
   * Rotate the token epoch
   * This immediately invalidates all currently issued JWTs
   */
  app.post(`/token/epoch/rotate`, abac.operator, Auth.rotateTokenEpoch)

  /*
   * Whoami/ping check
   */
  app.get(`/whoami`, abac.user, Auth.whoami)
  app.get(`/whoami/`, abac.user, Auth.whoami)

  /*
   * OIDC callback route
   */
  app.get(`/callback/oidc/:provider_id`, Auth.oidcCallback)
}
