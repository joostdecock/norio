/**
 * Unit tests for src/loaders/files.mjs
 *
 * All functions in this module are pure (no I/O), so no mocking is needed.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { asJsonOrYaml } from '../src/loaders/files.mjs'

describe('asJsonOrYaml: JSON input', () => {
  it('parses a valid JSON object string', () => {
    const result = asJsonOrYaml('{"a":1,"b":true}')
    assert.deepEqual(result, { a: 1, b: true })
  })

  it('parses a valid JSON array string', () => {
    const result = asJsonOrYaml('[1,2,3]')
    assert.deepEqual(result, [1, 2, 3])
  })

  it('returns false for an empty string', () => {
    assert.equal(asJsonOrYaml(''), false)
  })

  it('returns the string itself for a plain text string (YAML parses it as a scalar)', () => {
    /*
     * js-yaml successfully parses any bare string as a string scalar (truthy),
     * so the function returns it rather than false.
     */
    assert.equal(asJsonOrYaml('not json or yaml'), 'not json or yaml')
  })

  it('returns false for "null" (both parsers produce a falsy null)', () => {
    /*
     * yaml.load('null') → null (falsy); JSON.parse('null') → null (falsy)
     * Neither branch passes the truthiness check, so false is returned.
     */
    assert.equal(asJsonOrYaml('null'), false)
  })

  it('{bad json} is valid YAML — returns an object, not false', () => {
    // YAML flow-mapping syntax: { key: value }; "bad json" is the key, null the value.
    const result = asJsonOrYaml('{bad json}')
    assert.ok(result !== false)
    assert.equal(typeof result, 'object')
  })
})

describe('asJsonOrYaml: YAML input', () => {
  it('parses a valid YAML mapping', () => {
    const result = asJsonOrYaml('a: 1\nb: true')
    assert.deepEqual(result, { a: 1, b: true })
  })

  it('parses a valid YAML sequence', () => {
    const result = asJsonOrYaml('- foo\n- bar')
    assert.deepEqual(result, ['foo', 'bar'])
  })

  it('prefers YAML over JSON when input is valid YAML (which is a superset)', () => {
    // A plain JSON object is also valid YAML, js-yaml parses it first
    const result = asJsonOrYaml('{"x": 42}')
    assert.equal(result.x, 42)
  })
})

describe('asJsonOrYaml: base64 input', () => {
  it('decodes and parses base64-encoded JSON', () => {
    const encoded = Buffer.from('{"k":"v"}').toString('base64')
    const result = asJsonOrYaml(encoded, true)
    assert.deepEqual(result, { k: 'v' })
  })

  it('decodes and parses base64-encoded YAML', () => {
    const encoded = Buffer.from('name: morio\nversion: 1').toString('base64')
    const result = asJsonOrYaml(encoded, true)
    assert.deepEqual(result, { name: 'morio', version: 1 })
  })

  it('returns false for base64 that decodes to garbage', () => {
    const encoded = Buffer.from('!!!not parseable!!!').toString('base64')
    const result = asJsonOrYaml(encoded, true)
    assert.equal(result, false)
  })
})

