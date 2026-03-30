/**
 * Unit tests for src/lib/account.mjs
 *
 * The module imports { utils, log } from './utils.mjs', which is a heavily
 * bootstrapped singleton that calls getPreset(), creates a Store, and sets
 * up a REST client at load time.  We mock that module entirely and supply a
 * minimal fake so the helper functions under test can run in isolation.
 *
 * DB-calling functions (loadAccount, saveAccount, listAccounts, …) receive
 * their database access through utils.db, which we control via the mock.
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

// Closure variables that control mock DB behaviour
let mockDbReadResult = [200, { results: [{ columns: [], values: [] }] }]
let mockDbWriteResult = [200, {}]

const mockUtils = {
  db: {
    read: mock.fn(async () => mockDbReadResult),
    write: mock.fn(async () => mockDbWriteResult),
  },
  // asProvider calls getSettings('iam.providers', {})
  getSettings: mock.fn(() => ({})),
}

mock.module('../../src/lib/utils.mjs', {
  namedExports: { utils: mockUtils, log: mockLog },
})

const {
  asNull,
  clean,
  asString,
  asStatus,
  asRole,
  asJson,
  fromJson,
  asTime,
  fullId,
  loadAccount,
  saveAccount,
  listAccounts,
  deleteAccount,
  updateAccount,
  enableAccount,
} = await import('../../src/lib/account.mjs')

/*
 * Helper — build a minimal db read result in the rqlite columnar format
 */
function dbRow(columns, values) {
  return [200, { results: [{ columns, values: [values] }] }]
}

const ACCOUNT_COLS = [
  'id',
  'about',
  'status',
  'role',
  'created_by',
  'created_at',
  'provider',
  'updated_by',
  'updated_at',
  'password',
  'mfa',
  'scratch_codes',
  'last_login',
]

/*
 * asNull
 */
describe('asNull', () => {
  it('always returns null', () => {
    assert.equal(asNull(), null)
    assert.equal(asNull('anything'), null)
    assert.equal(asNull(42), null)
  })
})

/*
 * clean
 */
describe('clean', () => {
  it('lowercases and trims a username', () => {
    assert.equal(clean('Tony Soprano '), 'tony soprano')
  })

  it('returns null for null input', () => {
    assert.equal(clean(null), null)
  })

  it('coerces non-strings to lowercased strings', () => {
    assert.equal(clean(42), '42')
  })
})

/*
 * asString
 */
describe('asString', () => {
  it('returns the string unchanged', () => {
    assert.equal(asString('hello'), 'hello')
  })

  it('coerces a number to string', () => {
    assert.equal(asString(42), '42')
  })

  it('returns null for null input', () => {
    assert.equal(asString(null), null)
  })
})

/*
 * asStatus
 */
describe('asStatus', () => {
  it('returns a known status unchanged', () => {
    for (const s of ['pending', 'active', 'disabled']) {
      assert.equal(asStatus(s), s)
    }
  })

  it('lowercases the input before checking', () => {
    assert.equal(asStatus('ACTIVE'), 'active')
  })

  it('falls back to "disabled" and warns for an unknown status', () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(asStatus('bogus'), 'disabled')
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })
})

/*
 * asRole
 */
describe('asRole', () => {
  it('returns a known role unchanged', () => {
    for (const r of ['user', 'manager', 'operator', 'engineer', 'root']) {
      assert.equal(asRole(r), r)
    }
  })

  it('accepts the hidden "client" role', () => {
    assert.equal(asRole('client'), 'client')
  })

  it('lowercases the input before checking', () => {
    assert.equal(asRole('MANAGER'), 'manager')
  })

  it('falls back to "user" and warns for an unknown role', () => {
    mockLog.warn.mock.resetCalls()
    assert.equal(asRole('superadmin'), 'user')
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })
})

/*
 * asJson / fromJson
 */
describe('asJson', () => {
  it('JSON-stringifies an object', () => {
    assert.equal(asJson({ a: 1 }), '{"a":1}')
  })

  it('JSON-stringifies an array', () => {
    assert.equal(asJson([1, 2]), '[1,2]')
  })
})

describe('fromJson', () => {
  it('parses a JSON string back to an object', () => {
    assert.deepEqual(fromJson('{"a":1}'), { a: 1 })
  })

  it('round-trips through asJson and back', () => {
    const obj = { hash: 'abc', salt: 'def' }
    assert.deepEqual(fromJson(asJson(obj)), obj)
  })
})

/*
 * asTime
 */
describe('asTime', () => {
  it('converts a date string to ISO format', () => {
    const result = asTime('2024-06-15T10:00:00.000Z')
    assert.equal(result, '2024-06-15T10:00:00.000Z')
  })

  it('returns a current ISO timestamp when called with no argument', () => {
    const before = new Date().toISOString()
    const result = asTime()
    const after = new Date().toISOString()
    assert.ok(result >= before)
    assert.ok(result <= after)
  })

  it('output matches ISO 8601 format', () => {
    assert.match(asTime('2024-01-01'), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
  })
})

/*
 * fullId
 */
describe('fullId', () => {
  it('concatenates provider and id with a dot', () => {
    assert.equal(fullId('local', 'alice'), 'local.alice')
  })

  it('coerces non-string arguments', () => {
    assert.equal(fullId(1, 2), '1.2')
  })

  it('handles ids containing dots (provider is only the first segment)', () => {
    assert.equal(fullId('ldap', 'bob.smith'), 'ldap.bob.smith')
  })
})

/*
 * loadAccount
 */
describe('loadAccount', () => {
  it('returns false when db.read returns a non-200 status', async () => {
    mockDbReadResult = [500, {}]
    assert.equal(await loadAccount('local', 'alice'), false)
  })

  it('returns false when no account is found', async () => {
    mockDbReadResult = [200, { results: [{ columns: ACCOUNT_COLS, values: [] }] }]
    assert.equal(await loadAccount('local', 'ghost'), false)
  })

  it('returns the account object when exactly one row is found', async () => {
    const password = JSON.stringify({ hash: 'abc', salt: 'def' })
    mockDbReadResult = dbRow(ACCOUNT_COLS, [
      'local.alice',
      'Test user',
      'active',
      'user',
      'mrt.admin',
      '2024-01-01',
      'local',
      null,
      null,
      password,
      null,
      null,
      null,
    ])
    const account = await loadAccount('local', 'alice')
    assert.equal(account.status, 'active')
    assert.equal(account.role, 'user')
  })

  it('deserialises the password JSON field', async () => {
    const password = JSON.stringify({ hash: 'abc', salt: 'def' })
    mockDbReadResult = dbRow(ACCOUNT_COLS, [
      'local.alice',
      null,
      'active',
      'user',
      null,
      null,
      'local',
      null,
      null,
      password,
      null,
      null,
      null,
    ])
    const account = await loadAccount('local', 'alice')
    assert.deepEqual(account.password, { hash: 'abc', salt: 'def' })
  })

  it('extracts the username from the full id (strips provider prefix)', async () => {
    mockDbReadResult = dbRow(ACCOUNT_COLS, [
      'local.alice',
      null,
      'active',
      'user',
      null,
      null,
      'local',
      null,
      null,
      null,
      null,
      null,
      null,
    ])
    const account = await loadAccount('local', 'alice')
    assert.equal(account.username, 'alice')
  })

  it('returns false and warns when more than one row is found', async () => {
    mockLog.warn.mock.resetCalls()
    mockDbReadResult = [
      200,
      {
        results: [
          {
            columns: ACCOUNT_COLS,
            values: [
              [
                'local.dup',
                null,
                'active',
                'user',
                null,
                null,
                'local',
                null,
                null,
                null,
                null,
                null,
                null,
              ],
              [
                'local.dup',
                null,
                'active',
                'user',
                null,
                null,
                'local',
                null,
                null,
                null,
                null,
                null,
                null,
              ],
            ],
          },
        ],
      },
    ]
    const result = await loadAccount('local', 'dup')
    assert.equal(result, false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })
})

/*
 * saveAccount
 */
describe('saveAccount', () => {
  it('returns false and warns when id is missing', async () => {
    mockLog.warn.mock.resetCalls()
    const result = await saveAccount('local', false, {})
    assert.equal(result, false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('returns false and warns when provider is missing', async () => {
    mockLog.warn.mock.resetCalls()
    const result = await saveAccount(false, 'alice', {})
    assert.equal(result, false)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('calls db.write with a REPLACE INTO query', async () => {
    mockDbWriteResult = [200, {}]
    mockUtils.db.write.mock.resetCalls()
    await saveAccount('local', 'alice', { status: 'active', role: 'user' })
    assert.equal(mockUtils.db.write.mock.callCount(), 1)
    const [query] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('REPLACE INTO accounts'))
  })

  it('formats the password field as JSON in the query params', async () => {
    mockUtils.db.write.mock.resetCalls()
    const password = { hash: 'abc', salt: 'def' }
    await saveAccount('local', 'alice', { status: 'active', role: 'user', password })
    const [, params] = mockUtils.db.write.mock.calls[0].arguments
    assert.equal(params.password, JSON.stringify(password))
  })
})

/*
 * listAccounts
 */
describe('listAccounts', () => {
  it('returns false when db.read returns a non-200 status', async () => {
    mockDbReadResult = [500, {}]
    assert.equal(await listAccounts(), false)
  })

  it('returns an array of accounts on success', async () => {
    mockDbReadResult = [
      200,
      {
        results: [
          {
            columns: [
              'id',
              'about',
              'status',
              'role',
              'created_by',
              'created_at',
              'updated_by',
              'updated_at',
              'last_login',
              'provider',
            ],
            values: [
              ['local.alice', null, 'active', 'user', null, null, null, null, null, 'local'],
              ['local.bob', null, 'active', 'user', null, null, null, null, null, 'local'],
            ],
          },
        ],
      },
    ]
    const accounts = await listAccounts()
    assert.ok(Array.isArray(accounts))
    assert.equal(accounts.length, 2)
  })
})

/*
 * deleteAccount
 */
describe('deleteAccount', () => {
  it('returns false when id is missing', async () => {
    assert.equal(await deleteAccount(), false)
    assert.equal(await deleteAccount(false), false)
  })

  it('returns true when db.write returns 200', async () => {
    mockDbWriteResult = [200, {}]
    assert.equal(await deleteAccount('local.alice'), true)
  })

  it('returns false when db.write returns a non-200 status', async () => {
    mockDbWriteResult = [500, {}]
    assert.equal(await deleteAccount('local.alice'), false)
  })
})

/*
 * updateAccount
 */
describe('updateAccount', () => {
  it('returns false when id is missing', async () => {
    assert.equal(await updateAccount(null), false)
  })

  it('calls db.write with an UPDATE query', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await updateAccount('local.alice', 'new about', 'mrt.admin', new Date().toISOString())
    const [query] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('UPDATE accounts'))
  })
})

/*
 * enableAccount
 */
describe('enableAccount', () => {
  it('returns false when id is missing', async () => {
    assert.equal(await enableAccount(null), false)
  })

  it('calls db.write with an UPDATE setting the status', async () => {
    mockUtils.db.write.mock.resetCalls()
    mockDbWriteResult = [200, {}]
    await enableAccount('local.alice', 'active', 'mrt.admin', new Date().toISOString())
    const [query, params] = mockUtils.db.write.mock.calls[0].arguments
    assert.ok(query.includes('UPDATE accounts SET status'))
    assert.equal(params.status, 'active')
  })
})
