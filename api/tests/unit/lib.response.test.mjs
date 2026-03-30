/**
 * Unit tests for src/lib/response.mjs
 *
 * All three helpers are pure functions that operate on a mock Express
 * response object.  No mocking of modules is required.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { schemaViolation, setupNotPossible, setupTokenInvalid } from '../../src/lib/response.mjs'

/*
 * Helper — a minimal Express res mock that records calls and supports chaining
 */
const makeRes = () => {
  const res = {}
  res.status = mock.fn(() => res)
  res.send = mock.fn(() => res)
  res.end = mock.fn(() => res)
  return res
}

/*
 * schemaViolation
 */
describe('schemaViolation', () => {
  it('sets status 400', () => {
    const res = makeRes()
    schemaViolation({ details: [{ message: 'bad' }] }, res)
    assert.equal(res.status.mock.calls[0].arguments[0], 400)
  })

  it('sends the validation error messages as an errors array', () => {
    const res = makeRes()
    schemaViolation(
      { details: [{ message: 'field x is required' }, { message: 'field y too long' }] },
      res
    )
    const body = res.send.mock.calls[0].arguments[0]
    assert.deepEqual(body.errors, ['field x is required', 'field y too long'])
  })

  it('calls end()', () => {
    const res = makeRes()
    schemaViolation({ details: [{ message: 'bad' }] }, res)
    assert.equal(res.end.mock.callCount(), 1)
  })

  it('returns the res object (chainable)', () => {
    const res = makeRes()
    const result = schemaViolation({ details: [{ message: 'bad' }] }, res)
    assert.strictEqual(result, res)
  })
})

/*
 * setupNotPossible
 */
describe('setupNotPossible', () => {
  it('sets status 401', () => {
    const res = makeRes()
    setupNotPossible(res)
    assert.equal(res.status.mock.calls[0].arguments[0], 401)
  })

  it('sends the expected error message', () => {
    const res = makeRes()
    setupNotPossible(res)
    const body = res.send.mock.calls[0].arguments[0]
    assert.ok(Array.isArray(body.errors))
    assert.ok(body.errors[0].includes('does not allow'))
  })

  it('calls end()', () => {
    const res = makeRes()
    setupNotPossible(res)
    assert.equal(res.end.mock.callCount(), 1)
  })
})

/*
 * setupTokenInvalid
 */
describe('setupTokenInvalid', () => {
  it('sets status 401', () => {
    const res = makeRes()
    setupTokenInvalid(res)
    assert.equal(res.status.mock.calls[0].arguments[0], 401)
  })

  it('sends the expected error message about setup_token', () => {
    const res = makeRes()
    setupTokenInvalid(res)
    const body = res.send.mock.calls[0].arguments[0]
    assert.ok(Array.isArray(body.errors))
    assert.ok(body.errors[0].includes('setup_token'))
  })

  it('calls end()', () => {
    const res = makeRes()
    setupTokenInvalid(res)
    assert.equal(res.end.mock.callCount(), 1)
  })
})
