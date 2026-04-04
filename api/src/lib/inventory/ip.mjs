// Utils
import { isIP } from 'net'
import { log, utils } from '../utils.mjs'
// Load shared inventory code
import { addNonEnumProp, applyBaseEntity, resultsAsList } from './shared.mjs'

/**
 * Constructor for a Ip instance
 *
 * @param {string} ip - The Ip to preset this for reading
 */
export function Ip(ip = false) {
  // Non-enumerable properties
  addNonEnumProp(this, '_id', ip)
  addNonEnumProp(this, '_record', false)
  addNonEnumProp(this, '_saved', true)

  // Enumerable properties
  this.error = false

  return this
}

// Apply shared base entity methods (clear, setError, getError, setId, getId,
// setRecord, getRecord, setRecordField, setSaved, getSaved)
applyBaseEntity(Ip.prototype)

/**
 * Create an IP record
 *
 * @param {string} ip - The IP address to create
 * @return {boolean} created - true if created, false if validation fails or DB error
 */
Ip.prototype.create = async function (ip) {
  if (!ip) return false

  const version = isIP(ip)
  if (!version) {
    log.warn(`Refusing to create IP record for invalid address: ${ip}`)
    return false
  }
  const ipVersion = version === 4 ? 'IPv4' : 'IPv6'

  try {
    const result = await utils.db.write(
      `INSERT INTO inventory_ips(ip, version) VALUES (:ip, :version)`,
      { ip, version: ipVersion }
    )
    return Array.isArray(result) && result[0] === 200 && result[1]?.results?.[0]?.last_insert_id
      ? true
      : false
  } catch (err) {
    return false
  }
}

/**
 * Update an IP record's version field
 *
 * @param {string} ip - The IP address
 * @param {string} version - The new version string
 * @return {object|false} The updated record, or false on failure
 */
Ip.prototype.update = async function (ip, version = '') {
  if (!ip) return false

  await utils.db.write(`UPDATE inventory_ips SET version=:version WHERE ip=:ip`, { version, ip })

  return await this.read(ip)
}

/**
 * Save (upsert) the current IP instance to the database.
 *
 * Uses INSERT OR IGNORE so a duplicate insert is silently ignored rather than
 * blowing up with an ON CONFLICT error.  The instance fields are already set
 * via setIp() / setVersion() before calling this.
 *
 * @return {Ip} this - chainable
 */
Ip.prototype.save = async function () {
  if (!this.getId()) return this.setError('You must provide an ip')

  const ip = this.getId()
  const record = this.getRecord() || {}
  const version = record.version || (isIP(ip) === 4 ? 'IPv4' : isIP(ip) === 6 ? 'IPv6' : null)

  if (!version) return this.setError('Invalid IP address')

  try {
    const result = await utils.db.write(
      `INSERT OR IGNORE INTO inventory_ips(ip, version) VALUES(:ip, :version)`,
      { ip, version }
    )
    return result && Array.isArray(result) && result[0] === 200
      ? this.setSaved(true).setError(false)
      : this.setError('Failed to save record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Delete an IP record and all host-IP associations for it
 */
Ip.prototype.delete = async function () {
  if (!this.getId()) return this.setError('You must provide an ip')

  try {
    // Remove all host associations first
    await utils.db.write(`DELETE FROM inventory_host_ip WHERE ip = :ip`, { ip: this.getId() })
    // Then remove the IP record itself
    const result = await utils.db.write(`DELETE FROM inventory_ips WHERE ip = :ip`, {
      ip: this.getId(),
    })
    return result?.[0] === 200 ? this.clear() : this.setError('Failed to delete record')
  } catch (err) {
    return this.setError(err)
  }
}

/**
 * Read an IP record
 *
 * @param {string} ip - The IP address
 */
Ip.prototype.read = async function (ip) {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_ips WHERE ip=:ip`, { ip })

  if (status !== 200) return false
  const found = resultsAsList(result)

  if (found.length < 1) return false
  if (found.length === 1) return found[0]
  else {
    log.warn(`Found more than one ip in loadIp. This is unexpected.`)
    return false
  }
}

/**
 * Export the IP data (reads from DB if saved state is current)
 */
Ip.prototype.asData = async function () {
  if (!this.getId()) return this.setError('You must provide an ip')
  if (this.getSaved()) await this.read()
  return { ip: this.getId(), ...this.getRecord() }
}

/**
 * List all IP records
 */
Ip.prototype.list = async function () {
  const [status, result] = await utils.db.read(`SELECT * FROM inventory_ips ORDER BY ip`)
  return status === 200 ? resultsAsList(result) : false
}

/**
 * Check if an IP is available (not yet in the database)
 *
 * @param {string} ip - The IP address
 * @return {boolean} available - true if not found, false if exists
 */
Ip.prototype.isAvailable = async function (ip) {
  const [status, result] = await utils.db.read(`SELECT ip FROM inventory_ips WHERE ip=:ip`, { ip })
  if (status === 200) return resultsAsList(result).length === 0
  return false
}

/*
 * Field setters
 * Kept for API compatibility with save()-based callers
 */
Ip.prototype.setIp = function (ip) {
  return ip === undefined ? this : this.setRecordField('ip', ip).setSaved(false)
}
Ip.prototype.setVersion = function (version) {
  return version === undefined ? this : this.setRecordField('version', version).setSaved(false)
}
