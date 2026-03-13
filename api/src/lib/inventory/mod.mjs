// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Mod instance
 *
 * @param {string} mod - The module name to preset this for reading
 */
export function Mod(mod = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', mod)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Mod.prototype)

/**
 * Create a module record
 *
 * @param {string} mod - The module name
 * @param {string} data - The module data
 * @return {boolean} created - true if created, false on error
 */
Mod.prototype.create = async function (mod, data) {
  if (!mod) return false

  try {
    const result = await utils.db.write(
      `INSERT INTO inventory_mods(mod, data) VALUES (:mod, :data)`,
      { mod, data }
    )
    return Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id
      ? true
      : false
  } catch (err) {
    return false
  }
}

/**
 * Update a module record
 *
 * @param {string} mod - The module name
 * @param {string} data - The new data
 * @return {object|false} The updated record, or false on failure
 */
Mod.prototype.update = async function (mod, data = '') {
  if (!mod) return false

  await utils.db.write(`UPDATE inventory_mods SET data=:data WHERE mod=:mod`, { data, mod })

  return await this.read(mod)
}

/**
 * Save (upsert) the current Mod instance.
 *
 * Uses ON CONFLICT(mod) — the actual primary key of inventory_mods — instead
 * of the incorrect ON CONFLICT(id) that appears in other entity save() methods.
 *
 * @return {Mod} this - chainable
 */
Mod.prototype.save = async function () {
  if (!this.getId()) return this.setError('You must provide a mod')

  try {
    const data = { mod: this.getId(), ...this.getRecord() }
    const cols = Object.keys(data)
    const result = await utils.db.write(
      `INSERT INTO inventory_mods(${cols.join(', ')}) ` +
        `VALUES(${cols.map((f) => ':' + f).join(', ')}) ` +
        `ON CONFLICT(mod) DO UPDATE SET ` +
        cols.map((f) => `${f} = :${f}`).join(', '),
      data
    )
    return result && Array.isArray(result) && result[0] === 200
      ? this.setSaved(true).setError(false)
      : this.setError('Failed to update record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Delete a module record and all related data:
 *  - host-module associations (inventory_host_mod)
 *  - module variables (inventory_modvars)
 *  - module files (inventory_modfiles)
 */
Mod.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide a mod')

  try {
    const mod = this.getId()
    await utils.db.write(`DELETE FROM inventory_host_mod WHERE mod = :mod`, { mod })
    await utils.db.write(`DELETE FROM inventory_modvars WHERE mod = :mod`, { mod })
    await utils.db.write(`DELETE FROM inventory_modfiles WHERE mod = :mod`, { mod })
    const result = await utils.db.write(`DELETE FROM inventory_mods WHERE mod = :mod`, { mod })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read a module record
 *
 * @param {string} mod - The module name
 */
Mod.prototype.read = async function (mod) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_mods WHERE mod=:mod`, {
    mod,
  })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one mod in loadMod. This is unexpected.`)
    return false
  }
}

/**
 * List all module records
 */
Mod.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_mods ORDER BY mod`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if a module name is available (not yet in the database)
 *
 * @param {string} mod - The module name
 * @return {boolean} available - true if not found, false if exists
 */
Mod.prototype.isAvailable = async function (mod) {
  const [status, result] = await utils.db.read(
    `SELECT mod FROM inventory_mods WHERE mod=:mod`,
    { mod }
  )
  if (status === 200) return resultsAsList(result).length === 0
  return false
}

/*
 * Field setters — kept for API compatibility with save()-based callers
 */
Mod.prototype.setMod = function (mod) {
  return mod === undefined ? this : this.setRecordField('mod', mod).setSaved(false)
}
Mod.prototype.setData = function (data) {
  return data === undefined ? this : this.setRecordField('data', data).setSaved(false)
}
