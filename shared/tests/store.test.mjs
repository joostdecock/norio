/**
 * Unit tests for src/store.mjs
 *
 * Store   – constructor + prototype methods (get, set, setIfUnset, push, unset, extend)
 * unshift – pure path-prefix helper
 * setIfUnset – standalone object helper
 *
 * The only external dependency is ./logger.mjs (pino factory).
 * It is mocked so tests never instantiate a real pino logger.
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'


/*
 * Mock setup — before dynamic import of the module under test
 */
const mockLog = {
  debug: mock.fn(),
  info:  mock.fn(),
  warn:  mock.fn(),
  error: mock.fn(),
}

mock.module('../src/logger.mjs', {
  namedExports: {
    logger: () => mockLog,
  },
})

const { Store, unshift, setIfUnset } = await import('../src/store.mjs')


/*
 * Helpers
 */
// Silent logger passed to Store() — lets us capture warn calls per test
const makeLog = () => ({ debug: mock.fn(), info: mock.fn(), warn: mock.fn(), error: mock.fn() })
const make = () => new Store(makeLog())


/*
 * Store constructor
 */
describe('Store: constructor', () => {
  it('creates a Store instance', () => {
    assert.ok(make() instanceof Store)
  })

  it('log is a non-enumerable property', () => {
    const s = make()
    assert.ok(!Object.keys(s).includes('log'))
    assert.ok(Object.getOwnPropertyDescriptor(s, 'log') !== undefined)
  })

  it('uses the supplied logger', () => {
    const log = makeLog()
    const s = new Store(log)
    s.set('x', undefined)     // triggers a warn call on the supplied log
    assert.equal(log.warn.mock.callCount(), 1)
  })

  it('falls back to the module-level logger() instance when no log is given', () => {
    mockLog.warn.mock.resetCalls()
    const s = new Store()
    s.set('x', undefined)     // triggers warn on the fallback logger
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })
})


/*
 * Store.prototype.set
 */
describe('Store.prototype.set', () => {
  it('stores a value at a simple key', () => {
    const s = make()
    s.set('foo', 'bar')
    assert.equal(s.foo, 'bar')
  })

  it('stores a value at a dot-notation path', () => {
    const s = make()
    s.set('a.b.c', 42)
    assert.equal(s.a.b.c, 42)
  })

  it('is chainable (returns the Store instance)', () => {
    const s = make()
    assert.strictEqual(s.set('x', 1), s)
  })

  it('logs a warning when value is undefined', () => {
    const log = makeLog()
    const s = new Store(log)
    s.set('x', undefined)
    assert.equal(log.warn.mock.callCount(), 1)
  })

  it('does not warn for defined values', () => {
    const log = makeLog()
    const s = new Store(log)
    s.set('x', null)
    s.set('y', false)
    s.set('z', 0)
    assert.equal(log.warn.mock.callCount(), 0)
  })
})


/*
 * Store.prototype.get
 */
describe('Store.prototype.get', () => {
  it('retrieves a previously set value', () => {
    const s = make()
    s.set('key', 'value')
    assert.equal(s.get('key'), 'value')
  })

  it('retrieves a nested value via dot-notation', () => {
    const s = make()
    s.set('a.b', 99)
    assert.equal(s.get('a.b'), 99)
  })

  it('returns the default when the path is missing', () => {
    const s = make()
    assert.equal(s.get('missing', 'dflt'), 'dflt')
  })

  it('returns undefined when path is missing and no default is given', () => {
    const log = makeLog()
    const s = new Store(log)
    const result = s.get('missing')
    assert.equal(result, undefined)
  })

  it('logs a warning when path is missing and no default is given', () => {
    const log = makeLog()
    const s = new Store(log)
    s.get('missing')
    assert.equal(log.warn.mock.callCount(), 1)
  })

  it('does not warn when a default is provided and the path is missing', () => {
    const log = makeLog()
    const s = new Store(log)
    s.get('missing', 'fallback')
    assert.equal(log.warn.mock.callCount(), 0)
  })
})


/*
 * Store.prototype.setIfUnset
 */
describe('Store.prototype.setIfUnset', () => {
  it('sets the value when the path is not yet defined', () => {
    const s = make()
    s.setIfUnset('key', 'initial')
    assert.equal(s.get('key'), 'initial')
  })

  it('does not overwrite an existing value', () => {
    const s = make()
    s.set('key', 'original')
    s.setIfUnset('key', 'overwrite')
    assert.equal(s.get('key'), 'original')
  })

  it('is chainable when the path is already set', () => {
    const s = make()
    s.set('key', 1)
    assert.strictEqual(s.setIfUnset('key', 2), s)
  })

  it('logs a warning when value is undefined', () => {
    const log = makeLog()
    const s = new Store(log)
    s.setIfUnset('x', undefined)
    assert.equal(log.warn.mock.callCount(), 1)
  })
})


/*
 * Store.prototype.push
 */
describe('Store.prototype.push', () => {
  it('appends a value to an existing array', () => {
    const s = make()
    s.set('items', [1, 2])
    s.push('items', 3)
    assert.deepEqual(s.get('items'), [1, 2, 3])
  })

  it('accepts multiple values in one call (variadic)', () => {
    const s = make()
    s.set('items', [1])
    s.push('items', 2, 3, 4)
    assert.deepEqual(s.get('items'), [1, 2, 3, 4])
  })

  it('is chainable', () => {
    const s = make()
    s.set('items', [])
    assert.strictEqual(s.push('items', 1), s)
  })

  it('logs a warning and does not throw when the path is not an array', () => {
    const log = makeLog()
    const s = new Store(log)
    s.set('notAnArray', 'string')
    s.push('notAnArray', 1)
    assert.equal(log.warn.mock.callCount(), 1)
    assert.equal(s.get('notAnArray'), 'string')   // unchanged
  })

  it('logs a warning when the path does not exist', () => {
    const log = makeLog()
    const s = new Store(log)
    s.push('missing', 1)
    assert.equal(log.warn.mock.callCount(), 1)
  })
})


/*
 * Store.prototype.unset
 */
describe('Store.prototype.unset', () => {
  it('removes a previously set key', () => {
    const s = make()
    s.set('x', 1)
    s.unset('x')
    assert.equal(s.x, undefined)
  })

  it('removes a nested key without affecting siblings', () => {
    const s = make()
    s.set('a.b', 1)
    s.set('a.c', 2)
    s.unset('a.b')
    assert.equal(s.a.b, undefined)
    assert.equal(s.a.c, 2)
  })

  it('is chainable', () => {
    const s = make()
    assert.strictEqual(s.unset('anything'), s)
  })

  it('does not throw when unsetting a path that does not exist', () => {
    const s = make()
    assert.doesNotThrow(() => s.unset('never.existed'))
  })
})


/*
 * Store.prototype.extend
 */
describe('Store.prototype.extend', () => {
  it('adds a method to the store', () => {
    const s = make()
    s.extend([['greet', (_store) => 'hello']])
    assert.equal(typeof s.greet, 'function')
  })

  it('injected method receives the store as its first argument', () => {
    const s = make()
    s.set('val', 42)
    s.extend([['readVal', (store) => store.get('val')]])
    assert.equal(s.readVal(), 42)
  })

  it('forwards extra arguments to the injected method', () => {
    const s = make()
    s.extend([['add', (_store, a, b) => a + b]])
    assert.equal(s.add(3, 4), 7)
  })

  it('is chainable', () => {
    const s = make()
    assert.strictEqual(s.extend([['noop', () => {}]]), s)
  })

  it('warns and does not overwrite reserved method names', () => {
    const log = makeLog()
    const s = new Store(log)
    const reserved = ['set', 'setIfUnset', 'push', 'unset', 'get', 'extend']
    for (const name of reserved) {
      const original = s[name]
      s.extend([[name, () => 'injected']])
      assert.strictEqual(s[name], original, `${name} should not be overwritten`)
    }
    assert.equal(log.warn.mock.callCount(), reserved.length)
  })
})


/*
 * unshift (standalone helper)
 */
describe('unshift', () => {
  it('prepends prefix to an array path', () => {
    assert.deepEqual(unshift(['a', 'b'], ['c', 'd']), ['a', 'b', 'c', 'd'])
  })

  it('prepends prefix to a dot-notation string path', () => {
    assert.deepEqual(unshift(['a', 'b'], 'c.d'), ['a', 'b', 'c', 'd'])
  })

  it('handles an empty prefix', () => {
    assert.deepEqual(unshift([], 'x.y'), ['x', 'y'])
  })

  it('handles a single-segment string path', () => {
    assert.deepEqual(unshift(['root'], 'leaf'), ['root', 'leaf'])
  })
})


/*
 * setIfUnset (standalone helper)
 */
describe('setIfUnset (standalone)', () => {
  it('sets the value on an object when the path is undefined', () => {
    const obj = {}
    setIfUnset(obj, 'x', 42)
    assert.equal(obj.x, 42)
  })

  it('does not overwrite an existing value', () => {
    const obj = { x: 1 }
    setIfUnset(obj, 'x', 99)
    assert.equal(obj.x, 1)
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

