// Utils
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Mac instance
 *
 * @param {string} mac - The MAC address to preset this for reading
 */
export function Mac(mac = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', mac)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods
applyBaseEntity(Mac.prototype)

/**
 * Create a MAC address record
 *
 * @param {string} mac - The MAC address
 * @return {boolean} created - true if created, false on error
 */
Mac.prototype.create = async function (mac) {
  if (!mac) return false

  try {
    const result = await utils.db.write(`INSERT INTO inventory_macs(mac) VALUES (:mac)`, { mac })
    return Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id
      ? true
      : false
  } catch (err) {
    return false
  }
}

/**
 * Save (upsert) the current MAC instance.
 *
 * Since `mac` is the only field and is the primary key, "updating" is a no-op
 * on data.  INSERT OR IGNORE ensures idempotency without the broken
 * ON CONFLICT(id) reference (the table has no `id` column).
 *
 * @return {Mac} this - chainable
 */
Mac.prototype.save = async function () {
  if (!this.getId()) return this.setError('You must provide a mac')

  try {
    const result = await utils.db.write(
      `INSERT OR IGNORE INTO inventory_macs(mac) VALUES(:mac)`,
      { mac: this.getId() }
    )
    return result && Array.isArray(result) && result[0] === 200
      ? this.setSaved(true).setError(false)
      : this.setError('Failed to save record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Delete a MAC address record and all host-MAC associations for it
 */
Mac.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide a mac')

  try {
    // Remove all host associations first
    await utils.db.write(`DELETE FROM inventory_host_mac WHERE mac = :mac`, { mac: this.getId() })
    // Then remove the MAC record itself
    const result = await utils.db.write(`DELETE FROM inventory_macs WHERE mac = :mac`, {
      mac: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read a MAC address record
 *
 * @param {string} mac - The MAC address
 */
Mac.prototype.read = async function (mac) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_macs WHERE mac=:mac`, {
    mac,
  })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one mac in loadMac. This is unexpected.`)
    return false
  }
}

/**
 * Export the MAC data
 */
Mac.prototype.asData = async function () {
  if (!this.getId()) return this.setError('You must provide a mac')
  if (this.getSaved()) await this.read()
  return { mac: this.getId(), ...this.getRecord() }
}

/**
 * List all MAC address records
 */
Mac.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_macs ORDER BY mac`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if a MAC address is available (not yet in the database)
 *
 * @param {string} mac - The MAC address
 * @return {boolean} available - true if not found, false if exists
 */
Mac.prototype.isAvailable = async function (mac) {
  const [status, result] = await utils.db.read(
    `SELECT mac FROM inventory_macs WHERE mac=:mac`,
    { mac }
  )
  if (status === 200) return resultsAsList(result).length === 0
  return false
}

/*
 * Field setter — kept for API compatibility with save()-based callers
 */
Mac.prototype.setMac = function (mac) {
  return mac === undefined ? this : this.setRecordField('mac', mac).setSaved(false)
}
