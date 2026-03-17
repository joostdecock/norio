// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Modfile instance
 *
 * @param {string} id - The Modfile id to preset this for reading
 */
export function Modfile(id = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', id)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Modfile.prototype)

/**
 * Create a modfile record
 *
 * @param {string} id - The Modfile id
 * @param {string} mod - The module this file belongs to
 * @param {string} folder - The target folder
 * @param {string} file - The file name
 * @param {string} content - The file content
 * @param {string} source - The source reference
 * @return {boolean} created - true if created, false on error
 */
Modfile.prototype.create = async function (id, mod, folder, file, content, source) {
  if (!id) return false

  try {
    const result = await utils.db.write(
      `INSERT INTO inventory_modfiles(id, mod, folder, file, content, source)
       VALUES (:id, :mod, :folder, :file, :content, :source)`,
      { id, mod, folder, file, content, source }
    )
    return Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id
      ? true
      : false
  } catch (err) {
    return false
  }
}

/**
 * Update a modfile record
 *
 * @param {string} id - The Modfile id
 * @param {string} mod - The module name
 * @param {string} folder - The target folder
 * @param {string} file - The file name
 * @param {string} content - The file content
 * @param {string} source - The source reference
 * @return {object|false} The updated record, or false on failure
 */
Modfile.prototype.update = async function (
  id,
  mod = '',
  folder = '',
  file = '',
  content = '',
  source = ''
) {
  if (!id) return false

  await utils.db.write(
    `UPDATE inventory_modfiles SET mod=:mod, folder=:folder, file=:file, content=:content, source=:source WHERE id=:id`,
    { mod, folder, file, content, source, id }
  )

  return await this.read(id)
}

/**
 * Delete a modfile record
 */
Modfile.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide an id')

  try {
    const result = await utils.db.write(`DELETE FROM inventory_modfiles WHERE id = :id`, {
      id: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read a modfile record
 *
 * @param {string} id - The Modfile id
 */
Modfile.prototype.read = async function (id) {
  const [status, result] = await utils.db.read(
    `SELECT * FROM inventory_modfiles WHERE id=:id`,
    { id }
  )

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one modfile in loadModfile. This is unexpected.`)
    return false
  }
}

/**
 * List all modfile records
 */
Modfile.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_modfiles ORDER BY id`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if a modfile id is available
 *
 * @param {string} id - The Modfile id
 * @return {boolean} available - true if not found, false if exists
 */
Modfile.prototype.isAvailable = async function (id) {
  const [status, result] = await utils.db.read(
    `SELECT id FROM inventory_modfiles WHERE id=:id`,
    { id }
  )
  if (status === 200) return resultsAsList(result).length === 0
  return false
}
