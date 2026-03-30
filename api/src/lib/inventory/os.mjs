// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for an Os instance
 *
 * @param {string} id - The OS id to preset this for reading
 */
export function Os(id = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', id)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Os.prototype)

/**
 * Create an OS record
 *
 * @param {string} id - The OS id
 * @param {string} name - The OS name
 * @param {string} version - The OS version
 * @return {boolean} created - true if created, false on error
 */
Os.prototype.create = async function (id, name, version) {
  if (!id) return false

  try {
    const result = await utils.db.write(
      `INSERT INTO inventory_oss(id, name, version) VALUES (:id, :name, :version)`,
      { id, name, version }
    )
    return Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id
      ? true
      : false
  } catch (err) {
    return false
  }
}

/**
 * Update an OS record
 *
 * @param {string} id - The OS id
 * @param {string} name - The new name
 * @param {string} version - The new version
 * @return {object|false} The updated record, or false on failure
 */
Os.prototype.update = async function (id, name = '', version = '') {
  if (!id) return false

  await utils.db.write(`UPDATE inventory_oss SET name=:name, version=:version WHERE id=:id`, {
    name,
    version,
    id,
  })

  return await this.read(id)
}

/**
 * Delete an OS record and all host-OS associations for it
 */
Os.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide an id')

  try {
    // Remove all host associations first
    await utils.db.write(`DELETE FROM inventory_host_os WHERE os = :id`, { id: this.getId() })
    // Then remove the OS record itself
    const result = await utils.db.write(`DELETE FROM inventory_oss WHERE id = :id`, {
      id: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read an OS record
 *
 * @param {string} id - The OS id
 */
Os.prototype.read = async function (id) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_oss WHERE id=:id`, { id })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one os in loadOs. This is unexpected.`)
    return false
  }
}

/**
 * List all OS records
 */
Os.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_oss ORDER BY id`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if an OS id is available (not yet in the database)
 *
 * @param {string} id - The OS id
 * @return {boolean} available - true if not found, false if exists
 */
Os.prototype.isAvailable = async function (id) {
  const [status, result] = await utils.db.read(`SELECT id FROM inventory_oss WHERE id=:id`, { id })
  if (status === 200) return resultsAsList(result).length === 0
  return false
}
