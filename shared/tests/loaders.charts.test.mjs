/**
 * Unit tests for src/loaders/charts.mjs
 *
 * convertToChartFile is a pure function; no mocking required.
 * loadChartSeedData is an orchestrator that requires disk I/O and dynamic
 * imports and is therefore covered via integration tests.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { convertToChartFile } from '../src/loaders/charts.mjs'

describe('convertToChartFile', () => {
  it('returns a string that sets up window.morio globals', () => {
    const result = convertToChartFile({})
    assert.ok(result.includes('window.morio = window.morio || {}'))
    assert.ok(result.includes('window.morio.charts'))
  })

  it('includes the module name as a key', () => {
    const code = { myModule: { someMetric: 'function(d){return d}' } }
    const result = convertToChartFile(code)
    assert.ok(result.includes('"myModule"'))
  })

  it('includes the metricset name as a key', () => {
    const code = { mod: { cpu: 'function(d){return d}' } }
    const result = convertToChartFile(code)
    assert.ok(result.includes('"cpu"'))
  })

  it('includes the method source as a value', () => {
    const code = { mod: { mem: 'function(d){return d*2}' } }
    const result = convertToChartFile(code)
    assert.ok(result.includes('function(d){return d*2}'))
  })

  it('handles multiple modules and metricsets', () => {
    const code = {
      modA: { m1: 'fn1', m2: 'fn2' },
      modB: { m3: 'fn3' },
    }
    const result = convertToChartFile(code)
    assert.ok(result.includes('"modA"'))
    assert.ok(result.includes('"modB"'))
    assert.ok(result.includes('"m1"'))
    assert.ok(result.includes('"m3"'))
  })

  it('returns valid output for an empty code object', () => {
    const result = convertToChartFile({})
    assert.ok(typeof result === 'string')
    assert.ok(result.includes('window.morio.charts.metrics'))
  })
})
