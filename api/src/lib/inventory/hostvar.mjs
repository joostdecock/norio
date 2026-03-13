// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Hostvar instance
 *
 * @param {string} id - The Hostvar id to preset this for reading
 */
export function Hostvar(id = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', id)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Hostvar.prototype)

/**
 * Create (or upsert) a host variable record
 *
 * @param {string} key - The variable key name
 * @param {string} val - The variable value
 * @param {string} info - Optional description
 * @param {string} host - The host this variable belongs to
 * @param {boolean} upsert - Whether to overwrite an existing hostvar with the same host+key
 * @return {object|string|false} The created/updated record, an error code string, or false
 */
Hostvar.prototype.create = async function (key, val, info, host, upsert = false) {
  const unset = await this.isComboAvailable(host, key)
  if (!unset[0] && !upsert) return 'morio.api.upsert.required'

  const sql =
    !unset[0] && unset[1] && upsert
      ? `UPDATE inventory_hostvars SET val=:val, info=:info WHERE id=:id`
      : `INSERT INTO inventory_hostvars(key, val, info, host) VALUES (:key, :val, :info, :host)`
  const params = { key, val, info, host }
  if (!unset[0] && unset[1] && upsert) {
    params.id = unset[1]
    delete params.key
    delete params.host
  }
  try {
    const result = await utils.db.write(sql, params)
    const created =
      Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id

    if (created) return await this.read(params.id || result[1].results[0].last_insert_id)
  } catch (err) {
    return false
  }
}

/**
 * Update a host variable record
 *
 * @param {string} id - The Hostvar id
 * @param {string} key - The variable key name
 * @param {string} val - The variable value
 * @param {string} info - The description
 * @param {string} host - The host name
 * @return {object|false} The updated record, or false on failure
 */
Hostvar.prototype.update = async function (id, key = '', val = '', info = '', host = '') {
  if (!id) return false

  await utils.db.write(
    `UPDATE inventory_hostvars SET key=:key, val=:val, info=:info, host=:host WHERE id=:id`,
    { key, val, info, host, id }
  )

  return await this.read(id)
}

/**
 * Delete a host variable record
 */
Hostvar.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide an id')

  try {
    const result = await utils.db.write(`DELETE FROM inventory_hostvars WHERE id = :id`, {
      id: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read a host variable record
 *
 * @param {string} id - The Hostvar id
 */
Hostvar.prototype.read = async function (id) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_hostvars WHERE id=:id`, {
    id,
  })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one hostvar in loadHostvar. This is unexpected.`)
    return false
  }
}

/**
 * List all host variable records
 */
Hostvar.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_hostvars ORDER BY id`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if a hostvar id is available
 *
 * @param {string} id - The Hostvar id
 * @return {boolean} available - true if not found, false if exists
 */
Hostvar.prototype.isAvailable = async function (id) {
  const [status, result] = await utils.db.read(
    `SELECT id FROM inventory_hostvars WHERE id=:id`,
    { id }
  )
  if (status === 200) return resultsAsList(result).length === 0
  return false
}

/**
 * Check if a host+key combination already exists
 *
 * @param {string} host - The host name
 * @param {string} key - The variable key name
 * @return {[boolean, number|undefined]} [isAvailable, existingId]
 */
Hostvar.prototype.isComboAvailable = async function (host, key) {
  const [status, result] = await utils.db.read(
    `SELECT id FROM inventory_hostvars WHERE host=:host AND key=:key`,
    { host, key }
  )
  if (status === 200) {
    const hits = resultsAsList(result)
    return [hits.length === 0, hits[0]?.id]
  }

  return [false, false]
}
