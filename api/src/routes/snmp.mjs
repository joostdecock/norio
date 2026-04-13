import { Controller } from '#controllers/snmp'
import { abac } from '../middleware.mjs'

const SNMP = new Controller()

/**
 * This method adds the SNMP endpoints to Express
 *
 * @param {abject} app - The ExpressJS app
 */
export function routes(app) {
  /*
   * Write/Update a key
   */
  app.get(`/snmp/json`, abac.operator, SNMP.read)
}
