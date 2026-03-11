import yaml from 'js-yaml'
import { Buffer } from 'node:buffer'

/**
 * Helper method to parse a result as YAML or JSON
 *
 * @param {string} input - The input to parse
 * @param {bool} base64 - Whether or not the input is base64 encoded
 * @return {object|bool} - The object resulting from parsing input as YAML or JSON, or false if we failed
 */
export function asJsonOrYaml(input, base64 = false) {
  const data = base64 ? Buffer.from(input, 'base64').toString('utf-8') : input
  try {
    const yml = yaml.load(data)
    if (yml) return yml
  } catch (err) {
    // So it's not yaml
  }
  try {
    const json = JSON.parse(data)
    if (json) return json
  } catch (err) {
    // So it's not json either?
  }

  return false
}
