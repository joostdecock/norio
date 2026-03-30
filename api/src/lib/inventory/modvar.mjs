// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Modvar instance
 *
 * @param {string} id - The Modvar id to preset this for reading
 */
export function Modvar(id = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', id)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Modvar.prototype)

/**
 * Create a module variable record
 *
 * @param {string} id - The Modvar id (key name)
 * @param {string} val - The variable value
 * @param {string} info - Optional description
 * @param {string} mod - The module this variable belongs to
 * @return {boolean} created - true if created, false on error
 */
Modvar.prototype.create = async function (id, val, info, mod) {
  if (!id) return false

  try {
    const result = await utils.db.write(
      `INSERT INTO inventory_modvars(id, val, info, mod) VALUES (:id, :val, :info, :mod)`,
      { id, val, info, mod }
    )
    return Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id
      ? true
      : false
  } catch (err) {
    return false
  }
}

/**
 * Update a module variable record
 *
 * @param {string} id - The Modvar id
 * @param {string} val - The new value
 * @param {string} info - The new description
 * @param {string} mod - The module name
 * @return {object|false} The updated record, or false on failure
 */
Modvar.prototype.update = async function (id, val = '', info = '', mod = '') {
  if (!id) return false

  await utils.db.write(`UPDATE inventory_modvars SET val=:val, info=:info, mod=:mod WHERE id=:id`, {
    val,
    info,
    mod,
    id,
  })

  return await this.read(id)
}

/**
 * Delete a module variable record
 */
Modvar.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide an id')

  try {
    const result = await utils.db.write(`DELETE FROM inventory_modvars WHERE id = :id`, {
      id: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read a module variable record
 *
 * @param {string} id - The Modvar id
 */
Modvar.prototype.read = async function (id) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_modvars WHERE id=:id`, {
    id,
  })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one modvar in loadModvar. This is unexpected.`)
    return false
  }
}

/**
 * List all module variable records
 */
Modvar.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_modvars ORDER BY id`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if a modvar id is available
 *
 * @param {string} id - The Modvar id
 * @return {boolean} available - true if not found, false if exists
 */
Modvar.prototype.isAvailable = async function (id) {
  const [status, result] = await utils.db.read(`SELECT id FROM inventory_modvars WHERE id=:id`, {
    id,
  })
  if (status === 200) return resultsAsList(result).length === 0
  return false
}
