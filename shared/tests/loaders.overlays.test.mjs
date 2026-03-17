/**
 * Unit tests for src/loaders/overlays.mjs
 *
 * Pure functions (isSafePath, applyOverlay, applyOverlays) are tested with
 * static imports. I/O-dependent functions (getSettingsOverlayFiles,
 * applyOverlayFiles) are tested by mocking ../src/fs.mjs.
 *
 * Mocking pattern
 * ---------------
 * 1. Call mock.module() with closure variables BEFORE dynamically importing
 *    the module under test.
 * 2. Adjust closure variables inside each test to control mock behaviour.
 * 3. The dynamic `await import(...)` at the top level of this .mjs file runs
 *    after mock.module() has registered its intercept, so the module under
 *    test sees the mock when it resolves its own static imports.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { Report } from '../src/loaders/report.mjs'


/*
 * Helpers
 */
const nullLog = { debug() {}, info() {}, warn() {}, error() {} }
const makeReport = () => new Report(nullLog)


/*
 * Mock setup — must come before the dynamic import below
 */
// Closure variables that individual tests can change to control mock output
let mockDirContents = []    // returned by every readDirectory() call
let mockJsonFileData = null  // returned by readJsonFile()
let mockYamlFileData = null  // returned by readYamlFile()

mock.module('../src/fs.mjs', {
  namedExports: {
    readDirectory: async () => mockDirContents,
    readJsonFile:  async () => mockJsonFileData,
    readYamlFile:  async () => mockYamlFileData,
  },
})

// Dynamic import of the module under test — runs after mock.module()
const {
  isSafePath,
  applyOverlay,
  applyOverlays,
  getSettingsOverlayFiles,
  applyOverlayFiles,
} = await import('../src/loaders/overlays.mjs')


/*
 * isSafePath
 */
describe('isSafePath: safe paths', () => {
  it('accepts a simple key', () => {
    assert.equal(isSafePath('foo'), true)
  })

  it('accepts a dotted path', () => {
    assert.equal(isSafePath('a.b.c'), true)
  })

  it('accepts a numeric segment', () => {
    assert.equal(isSafePath('items.0'), true)
  })
})

describe('isSafePath: dangerous paths', () => {
  it('rejects __proto__', () => {
    assert.equal(isSafePath('__proto__'), false)
  })

  it('rejects a path containing __proto__ as a segment', () => {
    assert.equal(isSafePath('a.__proto__.b'), false)
  })

  it('rejects constructor', () => {
    assert.equal(isSafePath('constructor'), false)
  })

  it('rejects prototype', () => {
    assert.equal(isSafePath('a.prototype.polluted'), false)
  })
})


/*
 * applyOverlay: merge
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


/*
 * applyOverlay: ensure
 */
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


/*
 * applyOverlay: push
 */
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


/*
 * applyOverlay: drop
 */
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


/*
 * applyOverlay: set
 */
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


/*
 * applyOverlay: unset
 */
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


/*
 * applyOverlay: prototype pollution protection
 */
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


/*
 * applyOverlay: edge cases
 */
describe('applyOverlay: edge cases', () => {
  it('returns settings unchanged for an empty overlay', () => {
    const result = applyOverlay({ a: 1 }, {})
    assert.deepEqual(result, { a: 1 })
  })

  it('returns settings unchanged for an undefined overlay', () => {
    const result = applyOverlay({ a: 1 })
    assert.deepEqual(result, { a: 1 })
  })
})


/*
 * applyOverlays
 */
describe('applyOverlays', () => {
  it('applies multiple overlays in order', () => {
    const log = { debug: mock.fn() }
    const result = applyOverlays(
      { a: 1 },
      [{ set: { b: 2 } }, { set: { c: 3 } }],
      log
    )
    assert.equal(result.a, 1)
    assert.equal(result.b, 2)
    assert.equal(result.c, 3)
  })

  it('later overlays can overwrite earlier ones', () => {
    const log = { debug: mock.fn() }
    const result = applyOverlays({ x: 1 }, [{ set: { x: 2 } }, { set: { x: 3 } }], log)
    assert.equal(result.x, 3)
  })

  it('returns settings unchanged for an empty overlays array', () => {
    const log = { debug: mock.fn() }
    const result = applyOverlays({ a: 1 }, [], log)
    assert.deepEqual(result, { a: 1 })
  })
})


/*
 * getSettingsOverlayFiles  (uses mocked readDirectory)
 */
describe('getSettingsOverlayFiles', () => {
  it('returns empty json and yaml lists when directory is empty', async () => {
    mockDirContents = []
    const result = await getSettingsOverlayFiles()
    assert.deepEqual(result, { json: [], yaml: [] })
  })

  it('filters and sorts JSON files correctly', async () => {
    mockDirContents = ['b.json', 'a.json', 'README.md', '00invalid.json']
    const result = await getSettingsOverlayFiles()
    // Only files matching /^[a-z][a-z0-9._-]*\.json$/ are accepted;
    // names starting with a digit or uppercase are rejected
    assert.deepEqual(result.json, ['a.json', 'b.json'])
  })

  it('filters and sorts YAML files correctly', async () => {
    mockDirContents = ['z.yaml', 'a.yaml', 'A.yaml', 'test.yml']
    const result = await getSettingsOverlayFiles()
    // Only *.yaml (not *.yml) matching the safe-name regex
    assert.deepEqual(result.yaml, ['a.yaml', 'z.yaml'])
  })

  it('separates JSON and YAML from a mixed directory listing', async () => {
    mockDirContents = ['a.json', 'b.yaml', 'c.json', 'notes.txt']
    const result = await getSettingsOverlayFiles()
    assert.deepEqual(result.json, ['a.json', 'c.json'])
    assert.deepEqual(result.yaml, ['b.yaml'])
  })
})


/*
 * applyOverlayFiles  (uses mocked readJsonFile / readYamlFile)
 */
describe('applyOverlayFiles', () => {
  it('applies a JSON overlay file to settings', async () => {
    mockDirContents = ['a.json']
    mockJsonFileData = { set: { injected: 'yes' } }
    mockYamlFileData = null

    const log = { debug: mock.fn(), warn: mock.fn() }
    const result = await applyOverlayFiles({ base: 1 }, log)
    assert.equal(result.injected, 'yes')
    assert.equal(result.base, 1)
  })

  it('applies a YAML overlay file to settings', async () => {
    mockDirContents = ['b.yaml']
    mockJsonFileData = null
    mockYamlFileData = { set: { fromYaml: true } }

    const log = { debug: mock.fn(), warn: mock.fn() }
    const result = await applyOverlayFiles({}, log)
    assert.equal(result.fromYaml, true)
  })

  it('skips a file that fails to load (returns null)', async () => {
    mockDirContents = ['bad.json']
    mockJsonFileData = null   // simulates a parse error
    mockYamlFileData = null

    const log = { debug: mock.fn(), warn: mock.fn() }
    const result = await applyOverlayFiles({ untouched: 1 }, log)
    assert.equal(result.untouched, 1)
  })
})

