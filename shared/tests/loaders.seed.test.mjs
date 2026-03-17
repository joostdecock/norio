/**
 * Unit tests for src/loaders/seed.mjs
 *
 * copyPreseedFile
 * – Calls node:fs.promises (cp, chown) and ../src/fs.mjs (mkdir)
 * - Both are mocked
 *
 * ensurePreseededContent
 * – delegates to loadGitRepo from ./git.mjs
 * - Mocked a whole module
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'


/*
 * Mock setup — before dynamic import of the module under test
 */
// Closure variables
let mockMkdirOk = true
let mockCpError  = null    // set to an Error to simulate cp failure
let mockLoadGitRepoResult = true

const mockCp    = mock.fn(async () => { if (mockCpError) throw mockCpError })
const mockChown = mock.fn(async () => {})
const mockLoadGitRepo = mock.fn(async () => mockLoadGitRepoResult)

mock.module('node:fs', {
  namedExports: {
    promises: { cp: mockCp, chown: mockChown },
  },
})

mock.module('../src/fs.mjs', {
  namedExports: {
    mkdir: async () => mockMkdirOk,
  },
})

// Mock the whole git loader so ensurePreseededContent doesn't need a real repo
mock.module('../src/loaders/git.mjs', {
  namedExports: {
    loadGitRepo: mockLoadGitRepo,
  },
})

const { copyPreseedFile, ensurePreseededContent } = await import('../src/loaders/seed.mjs')


/*
 * copyPreseedFile
 */
describe('copyPreseedFile: happy path', () => {
  it('returns true on success', async () => {
    mockMkdirOk = true
    mockCpError = null
    mockCp.mock.resetCalls()

    const result = await copyPreseedFile({
      sourceFile: '/src/foo.yml',
      targetFile: 'foo.yml',
      targetFolder: '/dst',
    })
    assert.equal(result, true)
  })

  it('calls fs.promises.cp with the correct destination path', async () => {
    mockCpError = null
    mockCp.mock.resetCalls()

    await copyPreseedFile({
      sourceFile: '/src/foo.yml',
      targetFile: 'foo.yml',
      targetFolder: '/dst',
    })
    const [src, dst] = mockCp.mock.calls[0].arguments
    assert.equal(src, '/src/foo.yml')
    assert.equal(dst, '/dst/foo.yml')
  })

  it('calls chown on the folder and file when chownId is provided', async () => {
    mockCpError = null
    mockChown.mock.resetCalls()

    await copyPreseedFile(
      { sourceFile: '/src/f.yml', targetFile: 'f.yml', targetFolder: '/dst' },
      1000
    )
    // Two chown calls: one for folder, one for file
    assert.equal(mockChown.mock.callCount(), 2)
    assert.equal(mockChown.mock.calls[0].arguments[1], 1000)
  })

  it('skips chown when chownId is false', async () => {
    mockCpError = null
    mockChown.mock.resetCalls()

    await copyPreseedFile(
      { sourceFile: '/src/f.yml', targetFile: 'f.yml', targetFolder: '/dst' },
      false
    )
    assert.equal(mockChown.mock.callCount(), 0)
  })
})

describe('copyPreseedFile: failure handling', () => {
  it('returns false and does not throw when cp fails', async () => {
    mockCpError = new Error('disk full')
    const result = await copyPreseedFile({
      sourceFile: '/src/foo.yml',
      targetFile: 'foo.yml',
      targetFolder: '/dst',
    })
    assert.equal(result, false)
  })
})


/*
 * ensurePreseededContent
 */
describe('ensurePreseededContent', () => {
  it('does nothing when preseed has no git config', async () => {
    mockLoadGitRepo.mock.resetCalls()
    const log = { debug: mock.fn(), warn: mock.fn() }
    await ensurePreseededContent({}, log)
    assert.equal(mockLoadGitRepo.mock.callCount(), 0)
  })

  it('calls loadGitRepo for each configured git repo', async () => {
    mockLoadGitRepo.mock.resetCalls()
    mockLoadGitRepoResult = true
    const log = { debug: mock.fn(), warn: mock.fn() }
    const preseed = {
      git: {
        repoA: { url: 'https://example.com/a.git' },
        repoB: { url: 'https://example.com/b.git' },
      },
    }
    await ensurePreseededContent(preseed, log)
    assert.equal(mockLoadGitRepo.mock.callCount(), 2)
  })

  it('passes the gitroot argument through to loadGitRepo', async () => {
    mockLoadGitRepo.mock.resetCalls()
    const log = { debug: mock.fn(), warn: mock.fn() }
    const preseed = { git: { r: { url: 'https://example.com/r.git' } } }
    await ensurePreseededContent(preseed, log, '/custom/gitroot')
    const firstArg = mockLoadGitRepo.mock.calls[0].arguments[0]
    assert.equal(firstArg, '/custom/gitroot')
  })
})

