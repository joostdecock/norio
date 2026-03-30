/**
 * Unit tests for src/lib/apikey.mjs
 *
 * apikey.mjs imports { log, utils } from './utils.mjs' (the bootstrapped
 * singleton) and helper formatters from './account.mjs'.  We mock utils.mjs
 * so both files load cleanly without side effects.
 *
 * Mocking pattern — see shared/tests/loaders.overlays.test.mjs for a full
 * explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'

/*
 * Mock setup — before dynamic import of the module under test
 */
const mockLog = {
  debug: mock.fn(),
  info: mock.fn(),
  warn: mock.fn(),
  error: mock.fn(),
}

let mockDbReadResult = [200, { results: [{ columns: [], values: [] }] }]
let mockDbWriteResult = [200, {}]

const mockUtils = {
  db: {
    read: mock.fn(async () => mockDbReadResult),
    write: mock.fn(async () => mockDbWriteResult),
  },
  getSettings: mock.fn(() => ({})),
}

mock.module('../../src/lib/utils.mjs', {
  namedExports: { utils: mockUtils, log: mockLog },
})

const {
  loadApikey,
  loadAccountApikeys,
  deleteApikey,
  createApikey,
  updateApikey,
  updateLastLoginTime,
} = await import('../../src/lib/apikey.mjs')

/*
 * Helper — build a minimal db read result in the rqlite columnar format
 */
function dbRow(columns, values) {
  return [200, { results: [{ columns, values: [values] }] }]
}

const APIKEY_COLS = [
  'id',
  'name',
  'status',
  'role',
  'created_by',
  'created_at',
  'expires_at',
  'updated_by',
  'updated_at',
  'secret',
  'last_login',
]

/*
 * loadApikey
 */
describe('loadApikey', () => {
  it('returns false when db.read returns a non-200 status', async () => {
    mockDbReadResult = [500, {}]
    assert.equal(await loadApikey('key-abc'), false)
  })

  it('returns false when no key is found', async () => {
    mockDbReadResult = [200, { results: [{ columns: APIKEY_COLS, values: [] }] }]
    assert.equal(await loadApikey('key-ghost'), false)
  })

  it('returns the apikey object when exactly one row is found', async () => {
    const secret = JSON.stringify({ key: 'abc', secret: 'xyz' })
    mockDbReadResult = dbRow(APIKEY_COLS, [
      'key-abc',
      'My Key',
      'active',
      'user',
      'local.alice',
      '2024-01-01',
      '2025-01-01',
      null,
      null,
      secret,
      null,
    ])
    const key = await loadApikey('key-abc')
    assert.equal(key.name, 'My Key')
    assert.equal(key.status, 'active')
  })

  it('adds a key alias equal to id', async () => {
    const secret = JSON.stringify({ key: 'abc', secret: 'xyz' })
    mockDbReadResult = dbRow(APIKEY_COLS, [
      'key-abc',
      'My Key',
      'active',
      'user',
      'local.alice',
      '2024-01-01',
      '2025-01-01',
      null,
      null,
      secret,
      null,
    ])
    const key = await loadApikey('key-abc')
    assert.equal(key.key, key.id)
  })

  it('deserialises the secret JSON field', async () => {
    const secret = JSON.stringify({ key: 'abc', secret: 'xyz' })
    mockDbReadResult = dbRow(APIKEY_COLS, [
      'key-abc',
      'My Key',
      'active',
      'user',
      'local.alice',
      '2024-01-01',
      '2025-01-01',
      null,
      null,
      secret,
      null,
    ])
    const key = await loadApikey('key-abc')
    assert.deepEqual(key.secret, { key: 'abc', secret: 'xyz' })
  })

  it('returns false and warns when more than one row is found', async () => {
    mockLog.warn.mock.resetCalls()
    mockDbReadResult = [
      200,
      {
        results: [
          {
            columns: APIKEY_COLS,
            values: [
              ['dup', 'D', 'active', 'user', null, null, null, null, null, null, null],
              ['dup', 'D', 'active', 'user', null, null, null, null, null, null, null],
            ],
          },
        ],
      },
    ]
    const result = await loadApikey('dup')
    assert.equal(result, false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })
})

/*
 * loadAccountApikeys
 */
describe('loadAccountApikeys', () => {
  it('returns false when db.read returns a non-200 status', async () => {
    mockDbReadResult = [500, {}]
    assert.equal(await loadAccountApikeys('local.alice'), false)
  })

  it('returns an array of apikeys on success', async () => {
    mockDbReadResult = [
      200,
      {
        results: [
          {
            columns: [
              'id',
              'name',
              'status',
              'role',
              'created_by',
              'created_at',
              'expires_at',
              'updated_by',
              'updated_at',
              'last_login',
            ],
            values: [
              ['key-1', 'Key One', 'active', 'user', 'local.alice', null, null, null, null, null],
              ['key-2', 'Key Two', 'active', 'user', 'local.alice', null, null, null, null, null],
            ],
          },
        ],
      },
    ]
    const keys = await loadAccountApikeys('local.alice')
    assert.ok(Array.isArray(keys))
    assert.equal(keys.length, 2)
  })
})

/*
 * deleteApikey
 */
describe('deleteApikey', () => {
  it('returns false and warns when id is missing', async () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(await deleteApikey(), false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('returns true when db.write returns 200', async () => {
    mockDbWriteResult = [200, {}]
    assert.equal(await deleteApikey('key-abc'), true)
  })

  it('returns false when db.write returns a non-200 status', async () => {
    mockDbWriteResult = [500, {}]
    assert.equal(await deleteApikey('key-abc'), false)
  })

  it('calls db.write with a DELETE query', async () => {
    mockDbWriteResult = [200, {}]
    mockUtils.db.write.mock.resetCalls()
    await deleteApikey('key-abc')
    const [query] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('DELETE'))
    assert.ok(query.includes('apikeys'))
  })
})

/*
 * createApikey
 */
describe('createApikey', () => {
  it('returns false and warns when data.id is missing', async () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(await createApikey({}), false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('returns false and warns when no recognised fields are present', async () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(await createApikey({ id: 'key-x', unknown_field: 'value' }), false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('returns true when db.write returns 200', async () => {
    mockDbWriteResult = [200, {}]
    const result = await createApikey({
      id: 'key-x',
      name: 'My Key',
      role: 'user',
      status: 'active',
    })
    assert.equal(result, true)
  })

  it('calls db.write with an INSERT query', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await createApikey({ id: 'key-x', name: 'Test', role: 'user', status: 'active' })
    const [query] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('INSERT INTO apikeys'))
  })

  it('with recreate=true, calls db.write with a delete + insert pair', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await createApikey({ id: 'key-x', name: 'Test', role: 'user', status: 'active' }, true)
    // recreate passes an array of [query, params] pairs to db.write
    const [queries] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(Array.isArray(queries))
    assert.equal(queries.length, 2)
    assert.ok(queries[0][0].includes('DELETE'))
    assert.ok(queries[1][0].includes('INSERT'))
  })
})

/*
 * updateApikey
 */
describe('updateApikey', () => {
  it('returns false and warns when id is missing', async () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(await updateApikey(null, { name: 'new' }), false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('returns false and warns when no valid fields are supplied', async () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(await updateApikey('key-x', { unknown: 'field' }), false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('returns true when db.write returns 200', async () => {
    mockDbWriteResult = [200, {}]
    const result = await updateApikey('key-x', { name: 'New Name' })
    assert.equal(result, true)
  })

  it('calls db.write with an UPDATE query', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await updateApikey('key-x', { status: 'disabled' })
    const [query] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('UPDATE apikeys SET'))
  })

  it('includes only supplied valid fields in the SET clause', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await updateApikey('key-x', { name: 'N', status: 'active' })
    const [query] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('name'))
    assert.ok(query.includes('status'))
    assert.ok(!query.includes('role'))
  })
})

/*
 * updateLastLoginTime
 */
describe('updateLastLoginTime', () => {
  it('calls db.write for a valid id', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await updateLastLoginTime('key-x')
    assert.equal(mockUtils.db.write.mock.callCount(), 1)
  })
})
