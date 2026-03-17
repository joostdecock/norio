/**
 * Unit tests for src/utils.mjs
 *
 * Pure functions (asScalarOrJson, capitalize, cloneAsPojo, hashName, isError,
 * setIfUnset, reverseString, get, set) are tested without mocking.
 *
 * sleep  – tested with a real 1 ms sleep; fast enough for unit tests.
 *
 * attempt – tested with tiny every/timeout values (10 ms / 60 ms) so the
 *   suite stays fast while exercising the full retry + timeout logic.
 *
 * wrapExpress – deliberately not unit-tested: it registers process-level
 *   signal handlers and calls process.exit(), making it unsafe to invoke
 *   in a test runner without additional process isolation.
 *
 * utils.mjs imports hash() from ./crypto.mjs, which in turn statically
 * imports #config.  We mock #config to avoid needing real environment
 * variables or config files.
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'


/*
 * Mock setup — before dynamic import of the module under test
 */
mock.module('#config', {
  namedExports: {
    getPreset: () => '',
  },
})

const {
  get,
  set,
  asScalarOrJson,
  capitalize,
  cloneAsPojo,
  hashName,
  isError,
  setIfUnset,
  reverseString,
  sleep,
  attempt,
} = await import('../src/utils.mjs')


/*
 * get / set (lodash re-exports)
 */
describe('get / set (lodash re-exports)', () => {
  it('set writes a nested value and get reads it back', () => {
    const obj = {}
    set(obj, 'a.b.c', 42)
    assert.equal(get(obj, 'a.b.c'), 42)
  })

  it('get returns the default when the path is missing', () => {
    assert.equal(get({}, 'x.y', 'dflt'), 'dflt')
  })
})


/*
 * asScalarOrJson
 */
describe('asScalarOrJson', () => {
  it('returns empty string for undefined', () => {
    assert.equal(asScalarOrJson(undefined), '')
  })

  it('returns the string unchanged', () => {
    assert.equal(asScalarOrJson('hello'), 'hello')
  })

  it('returns the number unchanged', () => {
    assert.equal(asScalarOrJson(42), 42)
  })

  it('JSON-stringifies an array', () => {
    assert.equal(asScalarOrJson([1, 2]), '[1,2]')
  })

  it('JSON-stringifies an object', () => {
    assert.equal(asScalarOrJson({ a: 1 }), '{"a":1}')
  })

  it('JSON-stringifies a boolean', () => {
    assert.equal(asScalarOrJson(true), 'true')
  })
})


/*
 * capitalize
 */
describe('capitalize', () => {
  it('capitalises the first character of a string', () => {
    assert.equal(capitalize('hello'), 'Hello')
  })

  it('leaves an already-capitalised string unchanged', () => {
    assert.equal(capitalize('Hello'), 'Hello')
  })

  it('handles a single character', () => {
    assert.equal(capitalize('x'), 'X')
  })

  it('returns empty string for a non-string argument', () => {
    assert.equal(capitalize(42),    '')
    assert.equal(capitalize(null),  '')
    assert.equal(capitalize({}),    '')
  })

  it('returns empty string for an empty string', () => {
    assert.equal(capitalize(''), '')
  })
})


/*
 * cloneAsPojo
 */
describe('cloneAsPojo', () => {
  it('returns a deep copy with equal values', () => {
    const src = { a: { b: 1 } }
    assert.deepEqual(cloneAsPojo(src), src)
  })

  it('the clone does not share references with the original', () => {
    const src   = { a: { b: 1 } }
    const clone = cloneAsPojo(src)
    clone.a.b   = 99
    assert.equal(src.a.b, 1)
  })

  it('handles arrays', () => {
    const src = [1, [2, 3]]
    assert.deepEqual(cloneAsPojo(src), src)
  })
})


/*
 * hashName
 */
describe('hashName', () => {
  it('returns a 12-character string', () => {
    assert.equal(hashName('test').length, 12)
  })

  it('output contains only lowercase hex characters', () => {
    assert.match(hashName('morio'), /^[0-9a-f]{12}$/)
  })

  it('is deterministic', () => {
    assert.equal(hashName('same'), hashName('same'))
  })

  it('produces different hashes for different inputs', () => {
    assert.notEqual(hashName('a'), hashName('b'))
  })
})


/*
 * isError
 */
describe('isError', () => {
  it('returns true for an Error instance', () => {
    assert.equal(isError(new Error('oops')), true)
  })

  it('returns true for a subclass of Error', () => {
    assert.equal(isError(new TypeError('t')), true)
  })

  it('returns false for a plain string', () => {
    assert.equal(isError('oops'), false)
  })

  it('returns false for null', () => {
    assert.equal(isError(null), false)
  })

  it('returns false for an object that looks like an error', () => {
    assert.equal(isError({ message: 'oops', stack: '' }), false)
  })
})


/*
 * setIfUnset
 */
describe('setIfUnset', () => {
  it('sets the value when the path is currently undefined', () => {
    const obj = {}
    setIfUnset(obj, 'x', 1)
    assert.equal(obj.x, 1)
  })

  it('does not overwrite an existing value', () => {
    const obj = { x: 'original' }
    setIfUnset(obj, 'x', 'overwrite')
    assert.equal(obj.x, 'original')
  })

  it('returns the object in both cases', () => {
    const obj = {}
    assert.strictEqual(setIfUnset(obj, 'a', 1), obj)
    assert.strictEqual(setIfUnset(obj, 'a', 2), obj)
  })

  it('works with nested dot-notation paths', () => {
    const obj = {}
    setIfUnset(obj, 'a.b.c', 'deep')
    assert.equal(obj.a.b.c, 'deep')
  })
})


/*
 * reverseString
 */
describe('reverseString', () => {
  it('reverses a simple string', () => {
    assert.equal(reverseString('abc'), 'cba')
  })

  it('a palindrome reverses to itself', () => {
    assert.equal(reverseString('racecar'), 'racecar')
  })

  it('handles an empty string', () => {
    assert.equal(reverseString(''), '')
  })

  it('handles a single character', () => {
    assert.equal(reverseString('x'), 'x')
  })
})


/*
 * sleep
 */
describe('sleep', () => {
  it('resolves after approximately the requested time', async () => {
    const start = Date.now()
    await sleep(0.01)            // 10 ms
    const elapsed = Date.now() - start
    assert.ok(elapsed >= 8, `expected ≥ 8 ms, got ${elapsed}`)
  })

  it('returns a promise', () => {
    const result = sleep(0)
    assert.ok(typeof result.then === 'function')
    return result
  })
})


/*
 * attempt
 */
describe('attempt: immediate success', () => {
  it('resolves with the return value when run() succeeds on the first call', async () => {
    const result = await attempt({ every: 0.01, timeout: 0.1, run: async () => 'ok' })
    assert.equal(result, 'ok')
  })
})

describe('attempt: eventual success', () => {
  it('resolves once run() returns a truthy value on a later attempt', async () => {
    let calls = 0
    const result = await attempt({
      every: 0.01,
      timeout: 0.5,
      run: async () => { calls++; return calls >= 3 ? 'done' : false },
    })
    assert.equal(result, 'done')
  })
})

describe('attempt: timeout', () => {
  it('resolves with false when run() never succeeds within the timeout', async () => {
    const result = await attempt({
      every: 0.01,
      timeout: 0.05,
      run: async () => false,
    })
    assert.equal(result, false)
  })
})

describe('attempt: onFailedAttempt callback', () => {
  it('calls onFailedAttempt each time an interval attempt fails', async () => {
    const calls = []
    await attempt({
      every:            0.01,
      timeout:          0.06,
      run:              async () => false,
      onFailedAttempt:  (delta) => calls.push(delta),
    })
    assert.ok(calls.length >= 1)
  })
})

describe('attempt: validate function', () => {
  it('resolves immediately when validate(result) returns true', async () => {
    const result = await attempt({
      every:    0.01,
      timeout:  0.5,
      run:      async () => ({ status: 'ready' }),
      validate: (r) => r?.status === 'ready',
    })
    assert.deepEqual(result, { status: 'ready' })
  })

  it('keeps retrying when validate returns false even for a truthy run() result', async () => {
    let calls = 0
    const result = await attempt({
      every:    0.01,
      timeout:  0.5,
      run:      async () => { calls++; return calls >= 3 ? { status: 'ready' } : { status: 'pending' } },
      validate: (r) => r?.status === 'ready',
    })
    assert.deepEqual(result, { status: 'ready' })
    assert.ok(calls >= 3)
  })
})

