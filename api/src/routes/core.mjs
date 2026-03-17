import { Controller } from '#controllers/core'
import { abac } from '../middleware.mjs'

const Core = new Controller()

// prettier-ignore
/**
 * This method adds the core routes to Express
 *
 * @param {abject} app - The ExpressJS app
 */
export function routes(app) {

  /*
   * API route for initial setup of a Morio instance
   * Note: This is a public/anonymous route, but will only work in ephemeral state
   */
  app.post(`/setup`, Core.setup)

  /*
   * API route for continuing a subca setup of a Morio instance
   * Note: This is a public/anonymous route, but will only work in ephemeral state
   */
  app.patch(`/setup`, Core.subcaSetup)

  /*
   * API route to wipe the initial setup of a Morio instance
   * Note: This is a public/anonymous route, but will only work in ephemeral state with a subca setup
   */
  app.delete(`/setup`, Core.wipe)

  /*
   * API route to update (replace) Morio settings
   */
  app.post(`/settings`, abac.operator, Core.settings)

  /*
   * Create a certificate
   */
  app.post(`/ca/certificate`, abac.user, Core.createCertificate)

  /*
   * Get the sanitized settings
   */
  app.get(`/settings`, abac.operator, Core.getSettings)

  /*
   * Hit this route to get the running config
   */
  //app.get(`/config`, abac.operator, Core.getConfig)

  /*
   * Hit this route to get the running presets
   */
  app.get(`/presets`, abac.operator, Core.getPresets)

  /*
   * This route is called by core after reconfiguring itself
   */
  app.get(`/reload`, (req, res) => Core.reload(req, res))

  /*
   * This route will cause core to do a soft restart
   * Requires operator role or higher
   */
  app.get(`/restart`, abac.operator, (req, res) => Core.restart(req, res))

  /*
   * This route will cause core to reseed the configuration
   * Requires operator role or higher
   */
  app.get(`/reseed`, abac.operator, (req, res) => Core.reseed(req, res))

  /*
   * This route will export the key data
   * Only root can do this
   */
  app.get(`/export/keys`, abac.root, (req, res) => Core.exportKeys(req, res))

  /*
   * This route will rotate the Morio Root Token
   * Only operators can do this
   */
  app.post(`/rotate/mrt`, abac.operator, (req, res) => Core.rotateMrt(req, res))
}
