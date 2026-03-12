import { get, set } from '../utils.mjs'

/**
 * This is a helper object to handler reporting back
 * from various loaders handling seeding content.
 *
 * @contructor
 * @param {object} log - The logger object
 */
export function Report(log) {
  /*
   * Attach logger
   */
  this.log = log

  /*
   * Create data object
   */
  this.data = {}

  /*
   * Create sets object
   */
  this.sets = {}

  /*
   * Create feedback object
   */
  this.feedback = {
    error: new Set(),
    info: new Set(),
    warning: new Set(),
  }

  /*
   * Create counters object
   */
  this.counters = {}

  return this
}

/**
 * A method to report an error message
 *
 * @param {string} msg - The error message to report
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.error = function (msg) {
  if (msg) this.feedback.error.add(msg)

  return this
}

/**
 * A method to report an info message
 *
 * @param {string} msg - The info message to report
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.info = function (msg) {
  if (msg) this.feedback.info.add(msg)

  return this
}

/**
 * A method to report a warning message
 *
 * @param {string} msg - The warning message to report
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.warn = function (msg) {
  if (msg) this.feedback.warning.add(msg)

  // Return this to make this chainable
  return this
}

/**
 * A method to set data inside the report
 *
 * @param {string} path - The path to store the data under (see lodash.set())
 * @param {any} data - The data to store
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.set = function (path, data) {
  if (path) set(this.data, path, data)

  return this
}

/**
 * A method to get data inside the report
 *
 * @param {string} path - The path to store the data under (see lodash.set())
 * @param {any} dflt - The default to return if no data is stored at path
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.get = function (path, dflt) {
  return get(this.data, path, dflt)
}

/**
 * A method to increase a counter
 *
 * @param {string} counter - The counter name, will be initialized at 1 if it does not exist
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.incr = function (counter) {
  if (typeof this.counters[counter] === 'undefined') this.counters[counter] = 1
  else this.counters[counter]++

  return this
}

/**
 * A method to decrease a counter
 *
 * @param {string} counter - The counter name, will be initialized at 1 if it does not exist
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.decr = function (counter) {
  if (typeof this.counters[counter] === 'undefined') this.counters[counter] = -1
  else this.counters[counter]--

  return this
}

/**
 * A method to zero a counter
 *
 * @param {string} counter - The counter name, will be initialized at 1 if it does not exist
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.zero = function (counter) {
  this.counters[counter] = 0

  return this
}

/**
 * A method to add an entry to a set
 *
 * @param {string} set - The name of the set to add to
 * @param {any} data - The data to add
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.add = function (set, data) {
  if (typeof this.sets[set] === 'undefined') this.sets[set] = new Set()
  this.sets[set].add(data)

  return this
}

/**
 * A method to add an entry to a set as a string (assuring uniqueness for objects)
 *
 * @param {string} set - The name of the set to add to
 * @param {any} data - The data to add
 * @return {object} this - Returning this makes this method chainable
 */
Report.prototype.sadd = function (set, data) {
  if (typeof this.sets[set] === 'undefined') this.sets[set] = new Set()
  this.sets[set].add(JSON.stringify(data))

  return this
}

Report.prototype.load = function () {
  const sets = {}
  for (const [key, val] of Object.entries(this.sets)) sets[key] = val ? [...val] : undefined

  return {
    counters: this.counters,
    data: this.data,
    sets,
    feedback: {
      info: [...this.feedback.info],
      warn: [...this.feedback.warning],
      error: [...this.feedback.error],
    },
  }
}
