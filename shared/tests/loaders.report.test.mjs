/**
 * Unit tests for src/loaders/report.mjs
 *
 * The Report class is pure (no I/O), so no mocking is needed.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Report } from '../src/loaders/report.mjs'

// A silent logger — Report only calls log methods in callers, not internally
const nullLog = { debug() {}, info() {}, warn() {}, error() {} }
const make = () => new Report(nullLog)

describe('Report: feedback methods', () => {
  it('info() records an info message', () => {
    const r = make()
    r.info('hello')
    assert.deepEqual(r.load().feedback.info, ['hello'])
  })

  it('warn() records a warning', () => {
    const r = make()
    r.warn('careful')
    assert.deepEqual(r.load().feedback.warn, ['careful'])
  })

  it('error() records an error', () => {
    const r = make()
    r.error('boom')
    assert.deepEqual(r.load().feedback.error, ['boom'])
  })

  it('duplicate messages are deduplicated (Set semantics)', () => {
    const r = make()
    r.info('x').info('x')
    assert.deepEqual(r.load().feedback.info, ['x'])
  })

  it('ignores falsy arguments', () => {
    const r = make()
    r.info(undefined).warn('').error(null)
    const out = r.load()
    assert.equal(out.feedback.info.length, 0)
    assert.equal(out.feedback.warn.length, 0)
    assert.equal(out.feedback.error.length, 0)
  })

  it('methods are chainable', () => {
    const r = make()
    const returned = r.info('a')
    assert.strictEqual(returned, r)
  })
})

describe('Report: set / get', () => {
  it('set() stores a value at a path', () => {
    const r = make()
    r.set('a.b', 42)
    assert.equal(r.get('a.b'), 42)
  })

  it('get() returns the default when path is missing', () => {
    const r = make()
    assert.equal(r.get('missing', 'default'), 'default')
  })

  it('set() is reflected in load()', () => {
    const r = make()
    r.set('key', 'value')
    assert.equal(r.load().data.key, 'value')
  })
})

describe('Report: counters', () => {
  it('incr() initialises at 1', () => {
    const r = make()
    r.incr('c')
    assert.equal(r.load().counters.c, 1)
  })

  it('incr() increments an existing counter', () => {
    const r = make()
    r.incr('c').incr('c').incr('c')
    assert.equal(r.load().counters.c, 3)
  })

  it('decr() initialises at -1', () => {
    const r = make()
    r.decr('c')
    assert.equal(r.load().counters.c, -1)
  })

  it('zero() sets counter to 0', () => {
    const r = make()
    r.incr('c').incr('c').zero('c')
    assert.equal(r.load().counters.c, 0)
  })
})

describe('Report: sets', () => {
  it('add() stores a value in a named set', () => {
    const r = make()
    r.add('items', 'foo').add('items', 'bar')
    const out = r.load()
    assert.ok(out.sets.items.includes('foo'))
    assert.ok(out.sets.items.includes('bar'))
  })

  it('add() deduplicates values in a set', () => {
    const r = make()
    r.add('items', 'dup').add('items', 'dup')
    assert.equal(r.load().sets.items.length, 1)
  })

  it('sadd() JSON-stringifies values for object uniqueness', () => {
    const r = make()
    r.sadd('objs', { a: 1 }).sadd('objs', { a: 1 })
    assert.equal(r.load().sets.objs.length, 1)
  })

  it('sadd() treats structurally different objects as distinct', () => {
    const r = make()
    r.sadd('objs', { a: 1 }).sadd('objs', { a: 2 })
    assert.equal(r.load().sets.objs.length, 2)
  })
})

describe('Report: load()', () => {
  it('returns the expected top-level shape', () => {
    const r = make()
    const out = r.load()
    assert.ok('counters' in out)
    assert.ok('data' in out)
    assert.ok('sets' in out)
    assert.ok('feedback' in out)
    assert.ok(Array.isArray(out.feedback.info))
    assert.ok(Array.isArray(out.feedback.warn))
    assert.ok(Array.isArray(out.feedback.error))
  })

  it('serialises Sets to plain arrays', () => {
    const r = make()
    r.add('things', 1).add('things', 2)
    const out = r.load()
    assert.ok(Array.isArray(out.sets.things))
  })
})

