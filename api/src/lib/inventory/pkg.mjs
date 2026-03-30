// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Pkg instance
 *
 * @param {string} id - The package id to preset this for reading
 */
export function Pkg(id = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', id)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Pkg.prototype)

/**
 * Create a package record
 *
 * @param {string} id - The package id
 * @param {string} name - The package name
 * @param {string} version - The package version
 * @return {boolean} created - true if created, false on error
 */
Pkg.prototype.create = async function (id, name, version) {
  if (!id) return false

  try {
    const result = await utils.db.write(
      `INSERT INTO inventory_pkgs(id, name, version) VALUES (:id, :name, :version)`,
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
 * Update a package record
 *
 * @param {string} id - The package id
 * @param {string} name - The new name
 * @param {string} version - The new version
 * @return {object|false} The updated record, or false on failure
 */
Pkg.prototype.update = async function (id, name = '', version = '') {
  if (!id) return false

  await utils.db.write(`UPDATE inventory_pkgs SET name=:name, version=:version WHERE id=:id`, {
    name,
    version,
    id,
  })

  return await this.read(id)
}

/**
 * Delete a package record and all host-package associations for it
 */
Pkg.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide an id')

  try {
    // Remove all host associations first
    await utils.db.write(`DELETE FROM inventory_host_pkg WHERE pkg = :id`, { id: this.getId() })
    // Then remove the package record itself
    const result = await utils.db.write(`DELETE FROM inventory_pkgs WHERE id = :id`, {
      id: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read a package record
 *
 * @param {string} id - The package id
 */
Pkg.prototype.read = async function (id) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_pkgs WHERE id=:id`, { id })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one pkg in loadPkg. This is unexpected.`)
    return false
  }
}

/**
 * List all package records
 */
Pkg.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_pkgs ORDER BY id`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if a package id is available (not yet in the database)
 *
 * @param {string} id - The package id
 * @return {boolean} available - true if not found, false if exists
 */
Pkg.prototype.isAvailable = async function (id) {
  const [status, result] = await utils.db.read(`SELECT id FROM inventory_pkgs WHERE id=:id`, { id })
  if (status === 200) return resultsAsList(result).length === 0
  return false
}
