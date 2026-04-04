import { Controller } from '#controllers/status'
import { internalOnly } from '../middleware.mjs'

const Status = new Controller()

/**
 * This method adds the Docker routes to Express
 *
 * @param {abject} app - The ExpressJS app
 */
export function routes(app) {
  /*
   * Hit this route to get the MORIO status
   */
  app.get('/status', (req, res) => Status.status(req, res))

  /*
   * Hit this route to get the MORIO status, settings, config
   * and everything required to bootstrap the API.
   * Restricted to the API container (Layer 1 IP check only — this is how
   * the API gets the bootstrap secret in the first place).
   */
  app.get('/reload', internalOnly, (req, res) => Status.getReloadData(req, res))

  /*
   * Hit this route to match a Morio service container name to an IP address
   * This is typically use in internal routes (like the API's customToken endpoint)
   * to either restrict which services can access it, or encode the name of the
   * service in the generated token
   */
  app.get('/service-ip/:ip', internalOnly, (req, res) => Status.getServiceNameFromIp(req, res))
}
