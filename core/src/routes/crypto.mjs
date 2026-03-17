import { Controller } from '#controllers/crypto'
import { internalOnly } from '../middleware.mjs'

const Crypto = new Controller()

/**
 * This method adds the CA routes to Express
 *
 * @param {abject} app - The ExpressJS app
 */
export function routes(app) {
  /*
   * Get JWKS — public key info, safe to expose
   */
  app.get('/jwks', Crypto.getJwks)

  /*
   * Create a new certificate (internal-only)
   */
  app.post('/ca/certificate', internalOnly, Crypto.createCertificate)

  /*
   * Encrypt data (internal-only — uses cluster key material)
   */
  app.post('/encrypt', internalOnly, Crypto.encrypt)

  /*
   * Decrypt data (internal-only — uses cluster key material)
   */
  app.post('/decrypt', internalOnly, Crypto.decrypt)

  /*
   * Rotate the root token (internal-only)
   */
  app.post('/rotate/mrt', internalOnly, Crypto.rotateRootToken)

  /*
   * Validate the subca certificate against the CSR
   */
  app.post('/validate/subca', Crypto.validateSubca)
}
