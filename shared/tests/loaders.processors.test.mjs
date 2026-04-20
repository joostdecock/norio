/**
 * Unit tests for src/loaders/processors.mjs
 *
 * Pure functions (findTargetFile, hash, asTopicList, asModuleList,
 * asDatasetList, reduceStreamProcessorSettings, generateStreamProcessorBundle)
 * are tested without mocking.
 *
 * writeProcessorsBundle writes to disk, so ../src/fs.mjs is mocked.
 * generateStreamProcessorBundle calls utils.getSettings(); a fake utils is
 * passed directly.
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { Report } from '../src/loaders/report.mjs'


/*
 * Mock setup — before dynamic import of the module under test
 */
let mockMkdirOk    = true
let mockWriteFileOk = true

mock.module('../src/fs.mjs', {
  namedExports: {
    mkdir:     async () => mockMkdirOk,
    writeFile: async () => mockWriteFileOk,
    rm:        async () => true,
    readFile:  async () => null,
  },
})

// seed.mjs is imported transitively; mock it to avoid real fs calls
mock.module('../src/loaders/seed.mjs', {
  namedExports: {
    copyPreseedFile: async () => true,
  },
})

// git.mjs is imported transitively; mock it to avoid real git calls
mock.module('../src/loaders/git.mjs', {
  namedExports: {
    globFilesFromRepo: async () => ({ files: [], base: '' }),
  },
})

const {
  findTargetFile,
  hash,
  asTopicList,
  asModuleList,
  asDatasetList,
  reduceStreamProcessorSettings,
  generateStreamProcessorBundle,
  writeProcessorsBundle,
} = await import('../src/loaders/processors.mjs')


/*
 * Some helper vars
 */
const nullLog  = { debug() {}, info() {}, warn() {}, error() {} }
const makeReport = () => new Report(nullLog)
const fakeUtils  = { getSettings: (_path, dflt) => dflt }


/*
 * findTargetFile
 */
describe('findTargetFile: path traversal protection', () => {
  /*
   * The function strips the first 5 path segments (the leading '' from a
   * leading slash plus /etc/morio/shared/{hashName(repo)}) via .slice(5).
   * Paths therefore look like /etc/morio/shared/<hash>/a/b/c.mjs.
   */

  it('returns the path below the repo root', () => {
    // split('/').slice(5) strips ['', 'etc', 'morio', 'shared', 'a1b2c3']
    const result = findTargetFile('/etc/morio/shared/a1b2c3/foo/bar/baz.mjs')
    assert.equal(result, 'foo/bar/baz.mjs')
  })

  it('rejects a path with .. segment', () => {
    const result = findTargetFile('/etc/morio/shared/a1b2c3/foo/../../etc/passwd')
    assert.equal(result, false)
  })

  it('rejects a path with . segment', () => {
    const result = findTargetFile('/etc/morio/shared/a1b2c3/./foo/bar.mjs')
    assert.equal(result, false)
  })

  it('prepends topFolder when supplied', () => {
    const result = findTargetFile('/etc/morio/shared/a1b2c3/foo/bar.mjs', 'seeded')
    assert.equal(result, 'seeded/foo/bar.mjs')
  })

  it('rejects topFolder path traversal', () => {
    const result = findTargetFile('/etc/morio/shared/a1b2c3/foo/../../etc/passwd', 'seeded')
    assert.equal(result, false)
  })
})


/*
 * hash
 */
describe('hash', () => {
  it('returns a 32-character lowercase hex string', () => {
    const h = hash('test')
    assert.match(h, /^[0-9a-f]{32}$/)
  })

  it('is deterministic', () => {
    assert.equal(hash('hello'), hash('hello'))
  })

  it('produces different hashes for different inputs', () => {
    assert.notEqual(hash('a'), hash('b'))
  })
})


/*
 * asTopicList
 */
describe('asTopicList', () => {
  it('wraps a string in an array', () => {
    assert.deepEqual(asTopicList('my-topic'), ['my-topic'])
  })

  it('returns an array as-is', () => {
    assert.deepEqual(asTopicList(['a', 'b']), ['a', 'b'])
  })

  it('returns the values of an object', () => {
    assert.deepEqual(asTopicList({ t1: 'foo', t2: 'bar' }), ['foo', 'bar'])
  })

  it('returns [] for undefined / other types', () => {
    assert.deepEqual(asTopicList(undefined), [])
    assert.deepEqual(asTopicList(42), [])
  })
})


/*
 * asModuleList
 */
describe('asModuleList', () => {
  it('wraps a non-wildcard string in an array', () => {
    assert.deepEqual(asModuleList('mymod'), ['mymod'])
  })

  it('returns "*" for the literal wildcard string "*"', () => {
    assert.equal(asModuleList('*'), '*')
  })

  it('returns an array as-is', () => {
    assert.deepEqual(asModuleList(['a', 'b']), ['a', 'b'])
  })

  it('returns the values of an object', () => {
    assert.deepEqual(asModuleList({ m: 'mod1' }), ['mod1'])
  })
})


/*
 * asDatasetList
 */
describe('asDatasetList', () => {
  it('returns false for a falsy input', () => {
    assert.equal(asDatasetList(null), false)
    assert.equal(asDatasetList(undefined), false)
    assert.equal(asDatasetList(''), false)
  })

  it('wraps a string in an array', () => {
    assert.deepEqual(asDatasetList('ds'), ['ds'])
  })

  it('returns an array as-is', () => {
    assert.deepEqual(asDatasetList(['d1', 'd2']), ['d1', 'd2'])
  })

  it('returns the values of an object', () => {
    assert.deepEqual(asDatasetList({ d: 'val' }), ['val'])
  })
})


/*
 * reduceStreamProcessorSettings
 */
describe('reduceStreamProcessorSettings', () => {
  it('uses the Morio settings value when available', () => {
    const ps = { topics: ['default-topic'] }
    const ms = { tap: { settings: { myProc: { topics: ['override-topic'] } } } }
    const result = reduceStreamProcessorSettings('myProc', ps, ms, makeReport())
    assert.deepEqual(result.topics, ['override-topic'])
  })

  it('falls back to the processor default when Morio settings are absent', () => {
    const ps = { topics: ['default-topic'] }
    const result = reduceStreamProcessorSettings('myProc', ps, {}, makeReport())
    assert.deepEqual(result.topics, ['default-topic'])
  })

  it('resolves a dflt-style config key', () => {
    const ps = { threshold: { dflt: 10 } }
    const result = reduceStreamProcessorSettings('p', ps, {}, makeReport())
    assert.equal(result.threshold, 10)
  })

  it('sets enabled=true by default when not in processorSettings', () => {
    const result = reduceStreamProcessorSettings('p', { topics: [] }, {}, makeReport())
    assert.equal(result.enabled, true)
  })

  it('honours enabled=false from morioSettings', () => {
    const ps  = { topics: [] }
    const ms  = { tap: { settings: { p: { enabled: false } } } }
    const result = reduceStreamProcessorSettings('p', ps, ms, makeReport())
    assert.equal(result.enabled, false)
  })
})


// ---------------------------------------------------------------------------
// generateStreamProcessorBundle
// ---------------------------------------------------------------------------
describe('generateStreamProcessorBundle', () => {
  it('returns a string', async () => {
    const report = makeReport()
    const result = await generateStreamProcessorBundle(report, fakeUtils)
    assert.equal(typeof result, 'string')
  })

  it('includes the auto-generated header comment', async () => {
    const report = makeReport()
    const result = await generateStreamProcessorBundle(report, fakeUtils)
    assert.ok(result.includes('auto-generated by Morio'))
  })

  it('includes the topics export for an empty import set', async () => {
    const report = makeReport()
    const result = await generateStreamProcessorBundle(report, fakeUtils)
    assert.ok(result.includes('export const topics'))
  })

  it('includes an import statement for each processor file', async () => {
    const report = makeReport()
    report.set('imports', { 'proc-1': { file: 'seeded/index.mjs' } })
    report.set('settings.proc-1', { topics: ['my-topic'], modules: ['*'] })
    const result = await generateStreamProcessorBundle(report, fakeUtils)
    assert.ok(result.includes("import"))
    assert.ok(result.includes('seeded/index.mjs'))
  })

  it('includes all datasets if none are given', async () => {
    const report = makeReport()
    report.set('imports', {
      test: { file: 'some_file.mjs' }
    })
    report.set('settings', {
      test: {
        topics: ['logs'],
        modules: ['some-module'],
        enabled: true,
      }
    })
    const result = await generateStreamProcessorBundle(report, fakeUtils)
    assert.ok(result.includes(`code["test"]`))
  })
})


/*
 * writeProcessorsBundle
 */
describe('writeProcessorsBundle', () => {
  it('returns true on success', async () => {
    mockMkdirOk    = true
    mockWriteFileOk = true
    const report = makeReport()
    const result = await writeProcessorsBundle(report, fakeUtils)
    assert.equal(result, true)
  })

  it('records an error and returns undefined when mkdir fails', async () => {
    mockMkdirOk    = false
    mockWriteFileOk = true
    const report = makeReport()
    const result = await writeProcessorsBundle(report, fakeUtils)
    assert.equal(result, undefined)
    const out = report.load()
    assert.ok(out.feedback.error.length > 0)
  })
})

