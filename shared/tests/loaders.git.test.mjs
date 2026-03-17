/**
 * Unit tests for src/loaders/git.mjs
 *
 * fromRepo is a pure string check; all other exported functions depend on
 * the filesystem (../src/fs.mjs) or the simple-git library.  Both are
 * mocked below.
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'

/*
 * Mock setup — before dynamic import of the module under test
 */
// Closure variables
let mockGlobDirResult = []
let mockReadFileResult = null
let mockMkdirOk = true
let mockRmOk = true
let mockCloneError = null   // set to an Error to simulate clone failure

const mockClone = mock.fn(async () => {
  if (mockCloneError) throw mockCloneError
})

mock.module('simple-git', {
  namedExports: {
    simpleGit: () => ({ clone: mockClone }),
  },
})

mock.module('../src/fs.mjs', {
  namedExports: {
    globDir:  async () => mockGlobDirResult,
    readFile: async () => mockReadFileResult,
    mkdir:    async () => mockMkdirOk,
    rm:       async () => mockRmOk,
  },
})

const {
  fromRepo,
  globDataFromRepo,
  globFilesFromRepo,
  readFileFromRepo,
  loadPreseedFileFromRepo,
  loadGitRepo,
} = await import('../src/loaders/git.mjs')


/*
 * fromRepo
 */
describe('fromRepo', () => {
  it('returns true for a string starting with "git:"', () => {
    assert.equal(fromRepo('git:some/path'), true)
  })

  it('returns false for a plain path', () => {
    assert.equal(fromRepo('/etc/morio/some/path'), false)
  })

  it('returns false for an https URL', () => {
    assert.equal(fromRepo('https://example.com/repo'), false)
  })
})


/*
 * globDataFromRepo
 */
describe('globDataFromRepo', () => {
  it('returns an empty array when no files are found', async () => {
    mockGlobDirResult = []
    const result = await globDataFromRepo('**/*.yml', 'myrepo', '/etc/morio/shared')
    assert.deepEqual(result, [])
  })

  it('returns parsed data for each matching file', async () => {
    mockGlobDirResult = ['/etc/morio/shared/abc123/rule.yml']
    mockReadFileResult = 'key: value'
    const result = await globDataFromRepo('**/*.yml', 'myrepo', '/etc/morio/shared')
    assert.equal(result.length, 1)
    assert.deepEqual(result[0], { key: 'value' })
  })

  it('pushes false for files that fail to parse', async () => {
    mockGlobDirResult = ['/etc/morio/shared/abc123/bad.yml']
    mockReadFileResult = '!!!not parseable!!!'
    const result = await globDataFromRepo('**/*.yml', 'myrepo', '/etc/morio/shared')
    assert.equal(result.length, 1)
    assert.equal(result[0], false)
  })
})


/*
 * globFilesFromRepo
 */
describe('globFilesFromRepo', () => {
  it('returns an object with base and files', async () => {
    mockGlobDirResult = ['/etc/morio/shared/abc123/foo.yml']
    const result = await globFilesFromRepo('**/*.yml', 'myrepo', '/etc/morio/shared')
    assert.ok('base' in result)
    assert.ok('files' in result)
    assert.ok(Array.isArray(result.files))
  })

  it('files list matches what globDir returns', async () => {
    mockGlobDirResult = ['/etc/morio/shared/abc123/a.yml', '/etc/morio/shared/abc123/b.yml']
    const result = await globFilesFromRepo('**/*.yml', 'myrepo', '/etc/morio/shared')
    assert.equal(result.files.length, 2)
  })

  it('returns empty files for an empty directory', async () => {
    mockGlobDirResult = []
    const result = await globFilesFromRepo('**/*.yml', 'myrepo', '/etc/morio/shared')
    assert.deepEqual(result.files, [])
  })
})


/*
 * readFileFromRepo
 */
describe('readFileFromRepo', () => {
  it('returns file content', async () => {
    mockReadFileResult = 'content here'
    const result = await readFileFromRepo('myrepo', 'rules/foo.yml', '/etc/morio/shared')
    assert.equal(result, 'content here')
  })

  it('returns null when the file does not exist (readFile returns null)', async () => {
    mockReadFileResult = null
    const result = await readFileFromRepo('myrepo', 'missing.yml', '/etc/morio/shared')
    assert.equal(result, null)
  })
})


/*
 * loadPreseedFileFromRepo
 */
describe('loadPreseedFileFromRepo', () => {
  const preseed = { git: { myrepo: { url: 'https://example.com/repo.git' } } }
  const mockLog = { debug: mock.fn(), warn: mock.fn() }

  it('returns parsed data when the file is found', async () => {
    mockReadFileResult = 'a: 1'
    const result = await loadPreseedFileFromRepo('git:config.yml@myrepo', preseed, '/etc/morio/shared', mockLog)
    assert.deepEqual(result, { a: 1 })
  })

  it('returns false when the file is missing', async () => {
    mockReadFileResult = null
    const result = await loadPreseedFileFromRepo('git:missing.yml@myrepo', preseed, '/etc/morio/shared', mockLog)
    assert.equal(result, false)
  })

  it('falls back to the first git repo when no @ is specified', async () => {
    mockReadFileResult = 'x: 42'
    const result = await loadPreseedFileFromRepo('git:config.yml', preseed, '/etc/morio/shared', mockLog)
    assert.deepEqual(result, { x: 42 })
  })
})


/*
 * loadGitRepo
 */
describe('loadGitRepo: successful clone', () => {
  it('returns true when clone succeeds', async () => {
    mockCloneError = null
    mockMkdirOk = true
    mockRmOk = true
    mockClone.mock.resetCalls()

    const log = { warn: mock.fn(), debug: mock.fn() }
    const result = await loadGitRepo('/etc/morio/shared', 'myrepo', { url: 'https://example.com/repo.git' }, log)
    assert.equal(result, true)
    assert.equal(mockClone.mock.callCount(), 1)
  })

  it('passes --depth=1 and --recurse-submodules to git clone', async () => {
    mockCloneError = null
    mockClone.mock.resetCalls()

    const log = { warn: mock.fn() }
    await loadGitRepo('/etc/morio/shared', 'myrepo', { url: 'https://example.com/repo.git' }, log)
    const cloneArgs = mockClone.mock.calls[0].arguments
    // Third arg is the options array
    assert.ok(cloneArgs[2].includes('--depth=1'))
    assert.ok(cloneArgs[2].includes('--recurse-submodules'))
  })

  it('appends --branch when config.ref is set', async () => {
    mockCloneError = null
    mockClone.mock.resetCalls()

    const log = { warn: mock.fn() }
    await loadGitRepo('/etc/morio/shared', 'r', { url: 'https://example.com/r.git', ref: 'main' }, log)
    const opts = mockClone.mock.calls[0].arguments[2]
    assert.ok(opts.some((o) => o.startsWith('--branch=')))
  })
})

describe('loadGitRepo: embeds credentials in URL', () => {
  it('URL-encodes user and token into an https URL', async () => {
    mockCloneError = null
    mockClone.mock.resetCalls()

    const log = { warn: mock.fn() }
    await loadGitRepo('/root', 'r', {
      url: 'https://example.com/repo.git',
      user: 'user@org',
      token: 'tok:en',
    }, log)
    const clonedUrl = mockClone.mock.calls[0].arguments[0]
    assert.ok(clonedUrl.includes('user%40org'))
    assert.ok(clonedUrl.includes('tok%3Aen'))
  })
})

describe('loadGitRepo: failure handling', () => {
  it('returns false when clone throws', async () => {
    mockCloneError = new Error('network error')
    const log = { warn: mock.fn() }
    const result = await loadGitRepo('/etc/morio/shared', 'r', { url: 'https://example.com/r.git' }, log)
    assert.equal(result, false)
  })
})

