import { describe, it } from 'node:test'
import { strict as assert } from 'node:assert'
import { applyOverlay } from '../src/loaders/overlays.mjs'
import { findTargetFile } from '../src/loaders/processors.mjs'
import { isSafeRegexPattern } from '../src/loaders/sigma-compiler.mjs'

/*
 * applyOverlay
 */
describe('applyOverlay: merge', () => {
  it('soft-sets a missing key', () => {
    const result = applyOverlay({ a: 1 }, { merge: { b: 2 } })
    assert.equal(result.a, 1)
    assert.equal(result.b, 2)
  })

  it('does not overwrite an existing key (soft)', () => {
    const result = applyOverlay({ a: 1 }, { merge: { a: 99 } })
    assert.equal(result.a, 1)
  })

  it('accepts an array of merge objects', () => {
    const result = applyOverlay({}, { merge: [{ a: 1 }, { b: 2 }] })
    assert.equal(result.a, 1)
    assert.equal(result.b, 2)
  })
})

describe('applyOverlay: ensure', () => {
  it('adds an element when absent', () => {
    const result = applyOverlay({ arr: ['a'] }, { ensure: { arr: 'b' } })
    assert.deepEqual(result.arr, ['a', 'b'])
  })

  it('does not add a duplicate element', () => {
    const result = applyOverlay({ arr: ['a'] }, { ensure: { arr: 'a' } })
    assert.deepEqual(result.arr, ['a'])
  })

  it('creates the array when path is missing', () => {
    const result = applyOverlay({}, { ensure: { arr: 'x' } })
    assert.deepEqual(result.arr, ['x'])
  })
})

describe('applyOverlay: push', () => {
  it('always adds the element', () => {
    const result = applyOverlay({ arr: ['a'] }, { push: { arr: 'a' } })
    assert.deepEqual(result.arr, ['a', 'a'])
  })

  it('adds to a missing array', () => {
    const result = applyOverlay({}, { push: { arr: 'x' } })
    assert.deepEqual(result.arr, ['x'])
  })
})

describe('applyOverlay: drop', () => {
  it('removes a matching element', () => {
    const result = applyOverlay({ arr: ['a', 'b'] }, { drop: { arr: 'a' } })
    assert.deepEqual(result.arr, ['b'])
  })

  it('is a no-op when element is absent', () => {
    const result = applyOverlay({ arr: ['b'] }, { drop: { arr: 'a' } })
    assert.deepEqual(result.arr, ['b'])
  })

  it('is a no-op when path is missing', () => {
    const result = applyOverlay({}, { drop: { arr: 'a' } })
    assert.deepEqual(result, {})
  })
})

describe('applyOverlay: set', () => {
  it('hard-sets a new key', () => {
    const result = applyOverlay({}, { set: { 'a.b': 42 } })
    assert.equal(result.a.b, 42)
  })

  it('overwrites an existing key', () => {
    const result = applyOverlay({ x: 1 }, { set: { x: 2 } })
    assert.equal(result.x, 2)
  })
})

describe('applyOverlay: unset', () => {
  it('removes a key', () => {
    const result = applyOverlay({ x: 1, y: 2 }, { unset: { x: true } })
    assert.equal(result.x, undefined)
    assert.equal(result.y, 2)
  })

  it('is a no-op for a missing key', () => {
    const result = applyOverlay({ y: 2 }, { unset: { z: true } })
    assert.equal(result.y, 2)
  })
})

describe('applyOverlay: prototype pollution protection', () => {
  it('blocks __proto__ in ensure path', () => {
    const obj = {}
    applyOverlay(obj, { ensure: { '__proto__.injected': 'bad' } })
    assert.equal({}.injected, undefined)
  })

  it('blocks constructor in set path', () => {
    const obj = {}
    applyOverlay(obj, { set: { 'constructor.injected': 'bad' } })
    assert.notEqual(Object.constructor.injected, 'bad')
  })

  it('blocks prototype in push path', () => {
    const obj = {}
    applyOverlay(obj, { push: { 'prototype.injected': 'bad' } })
    assert.equal(Object.prototype.injected, undefined)
  })

  it('blocks __proto__ in drop path', () => {
    const obj = { '__proto__': ['bad'] }
    applyOverlay(obj, { drop: { '__proto__': 'bad' } })
    assert.equal({}.bad, undefined)
  })

  it('blocks __proto__ in unset path', () => {
    const obj = {}
    applyOverlay(obj, { unset: { '__proto__': true } })
    assert.equal({}.injected, undefined)
  })
})

describe('applyOverlay: empty overlay', () => {
  it('returns settings unchanged for empty overlay', () => {
    const settings = { a: 1 }
    const result = applyOverlay(settings, {})
    assert.deepEqual(result, { a: 1 })
  })

  it('returns settings unchanged for undefined overlay', () => {
    const settings = { a: 1 }
    const result = applyOverlay(settings)
    assert.deepEqual(result, { a: 1 })
  })
})

/*
 * findTargetFile
 */
describe('findTargetFile: path traversal', () => {
  it('accepts a normal relative path', () => {
    const input = '/etc/morio/shared/repo/id/foo/bar/baz.mjs'
    const result = findTargetFile(input)
    assert.equal(result, 'bar/baz.mjs')
  })

  it('rejects a path with .. segment', () => {
    const input = '/etc/morio/shared/repo/id/foo/../../../etc/passwd'
    const result = findTargetFile(input)
    assert.equal(result, false)
  })

  it('rejects a path with . segment', () => {
    const input = '/etc/morio/shared/repo/id/./foo/bar.mjs'
    const result = findTargetFile(input)
    assert.equal(result, false)
  })

  it('prepends topFolder when supplied', () => {
    const input = '/etc/morio/shared/repo/id/foo/bar.mjs'
    const result = findTargetFile(input, 'seeded')
    assert.equal(result, 'seeded/bar.mjs')
  })

  it('rejects topFolder path traversal', () => {
    const input = '/etc/morio/shared/repo/id/foo/../../../etc/passwd'
    const result = findTargetFile(input, 'seeded')
    assert.equal(result, false)
  })
})

/*
 * isSafeRegexPattern (ReDoS protection)
 */
describe('isSafeRegexPattern: safe patterns', () => {
  it('accepts a plain string pattern', () => {
    assert.equal(isSafeRegexPattern('hello'), true)
  })

  it('accepts a simple alternation', () => {
    assert.equal(isSafeRegexPattern('foo|bar'), true)
  })

  it('accepts a basic quantifier without nesting', () => {
    assert.equal(isSafeRegexPattern('a+b'), true)
  })

  it('accepts a character class with quantifier', () => {
    assert.equal(isSafeRegexPattern('[a-z]+'), true)
  })
})

describe('isSafeRegexPattern: dangerous patterns', () => {
  it('rejects nested quantifier in group', () => {
    assert.equal(isSafeRegexPattern('(a+)+'), false)
  })

  it('rejects alternation group with outer quantifier', () => {
    assert.equal(isSafeRegexPattern('(a|b)+'), false)
  })

  it('rejects pattern longer than 500 chars', () => {
    assert.equal(isSafeRegexPattern('a'.repeat(501)), false)
  })

  it('rejects non-string input', () => {
    assert.equal(isSafeRegexPattern(null), false)
    assert.equal(isSafeRegexPattern(42), false)
  })
})
