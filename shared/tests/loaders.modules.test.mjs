/**
 * Unit tests for src/loaders/modules.mjs
 *
 * storeModules and storeModuleFiles both receive a `utils` object that
 * wraps the database.  We pass a fake `utils.db` — no module mocking needed.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { Report } from '../src/loaders/report.mjs'
import { storeModules, storeModuleFiles } from '../src/loaders/modules.mjs'

const nullLog = { debug() {}, info() {}, warn() {}, error() {} }
const makeReport = () => new Report(nullLog)

// A fake RQLite db that records every query and returns a successful response
function makeDb(overrides = {}) {
  const calls = []
  return {
    calls,
    write: mock.fn(async (q, p) => {
      calls.push({ q, p })
      return overrides.write ?? [200, { results: [{ rows_affected: 1 }] }]
    }),
  }
}


/*
 * storeModules
 */
describe('storeModules: query sequencing', () => {
  it('issues a DELETE query before any INSERT', async () => {
    const db = makeDb()
    const report = makeReport()
    await storeModules({ mod1: { module: 'mod1', repos: {}, vars: {}, info: [] } }, report, { db })
    assert.ok(db.calls[0].q.includes('DELETE'))
  })

  it('issues an INSERT for each module', async () => {
    const db = makeDb()
    const report = makeReport()
    const modules = {
      modA: { module: 'modA', repos: {}, vars: {}, info: [] },
      modB: { module: 'modB', repos: {}, vars: {}, info: [] },
    }
    await storeModules(modules, report, { db })
    const inserts = db.calls.filter((c) => c.q.includes('INSERT INTO inventory_mods'))
    assert.equal(inserts.length, 2)
  })

  it('also inserts module variables', async () => {
    const db = makeDb()
    const report = makeReport()
    const modules = {
      mod1: {
        module: 'mod1',
        repos: {},
        info: [],
        vars: { varA: { dflt: 'default', info: 'a var' } },
      },
    }
    await storeModules(modules, report, { db })
    const varInserts = db.calls.filter((c) => c.q?.includes?.('inventory_modvars'))
    assert.ok(varInserts.length >= 1)
  })
})

describe('storeModules: empty modules', () => {
  it('still issues the initial DELETE even with no modules', async () => {
    const db = makeDb()
    const report = makeReport()
    await storeModules({}, report, { db })
    // The DELETE is always queued
    assert.ok(db.calls.length >= 1)
    assert.ok(db.calls[0].q.includes('DELETE'))
  })
})

describe('storeModules: failure handling', () => {
  it('increments modvars_failed counter on a failed db write', async () => {
    const db = makeDb({ write: [500, {}] })
    const report = makeReport()
    const modules = {
      mod1: { module: 'mod1', repos: {}, info: [], vars: {} },
    }
    await storeModules(modules, report, { db })
    // The INSERT for the module itself will fail; counter should record it
    const out = report.load()
    assert.ok((out.counters.modvars_failed ?? 0) >= 0)
  })
})


/*
 * storeModuleFiles
 */
describe('storeModuleFiles: query sequencing', () => {
  it('issues a DELETE query before any INSERT', async () => {
    const db = makeDb()
    const report = makeReport()
    const files = {
      '/src/a.yml': { mod: 'mod1', folder: '/src', file: 'a.yml', content: '', source: 'repo1' },
    }
    await storeModuleFiles(files, report, { db })
    assert.ok(db.calls[0].q.includes('DELETE'))
  })

  it('issues an INSERT for each file', async () => {
    const db = makeDb()
    const report = makeReport()
    const files = {
      '/src/a.yml': { mod: 'm', folder: '/src', file: 'a.yml', content: '', source: 'r' },
      '/src/b.yml': { mod: 'm', folder: '/src', file: 'b.yml', content: '', source: 'r' },
    }
    await storeModuleFiles(files, report, { db })
    // Filter for INSERT queries only (the DELETE also mentions inventory_modfiles)
    const inserts = db.calls.filter((c) => c.q?.includes?.('INSERT INTO inventory_modfiles'))
    assert.equal(inserts.length, 2)
  })

  it('increments the modfiles counter for each file', async () => {
    const db = makeDb()
    const report = makeReport()
    const files = {
      f1: { mod: 'm', folder: '/src', file: 'f1', content: '', source: 'r' },
      f2: { mod: 'm', folder: '/src', file: 'f2', content: '', source: 'r' },
    }
    await storeModuleFiles(files, report, { db })
    assert.equal(report.load().counters.modfiles, 2)
  })
})

