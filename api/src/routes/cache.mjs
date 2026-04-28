import { Controller } from '#controllers/cache'
import { abac } from '../middleware.mjs'

const Cache = new Controller()

/**
 * This method adds the cache endpoints to Express
 *
 * @param {abject} app - The ExpressJS app
 */
export function routes(app) {
  /*
   * Read the list of keynames from the cache
   */
  app.get(`/cache/glob/*`, abac.operator, Cache.listKeys)

  /*
   * Read keys from the cache based on a glob pattern
   */
  app.get(`/cache/globget/*`, abac.operator, Cache.globReadKeys)

  /*
   * Read the list of keynames from the cache
   */
  app.get(`/cache/keys`, abac.operator, Cache.listKeys)

  /*
   * Read a list of keys with a given prefix from the cache
   * This route exists to facilitate access control as one can control access
   * based on the URL but not on the POST body. So this allows you to grant
   * access to keys with a given prefix, for example all healthcheck data.
   */
  app.post(`/cache/prefixed-keys/:prefix`, abac.operator, (req, res) =>
    Cache.readPrefixedKeys(req, res, false)
  )

  /*
   * Read a list of keys from the cache
   */
  app.post(`/cache/keys`, abac.operator, (req, res) => Cache.readKeys(req, res, false))

  /*
   * Read a list of keys with a given prefix from the cache but only return 1 record of lists in Redis
   * This route exists to facilitate access control as one can control access
   * based on the URL but not on the POST body. So this allows you to grant
   * access to keys with a given prefix, for example all healthcheck data.
   */
  app.post(`/cache/prefixed-skimkeys/:prefix`, abac.operator, (req, res) =>
    Cache.readPrefixedKeys(req, res, true)
  )

  /*
   * Read a list of keys from the cache but only return 1 record of lists in Redis
   */
  app.post(`/cache/skimkeys`, abac.operator, (req, res) => Cache.readKeys(req, res, true))

  /*
   * Read a key from the cache
   */
  app.get(`/cache/keys/*`, abac.operator, Cache.readKey)

  /*
   * Delete a single key from the cache
   */
  app.delete(`/cache/keys/*`, abac.operator, Cache.deleteKey)
}
