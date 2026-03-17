/**
 * Unit tests for src/lib/mfa.mjs
 *
 * mfa.mjs exports a single object with two methods:
 *   enroll(username)                         – generates a TOTP secret + QR code
 *   verify(token, secret, hashedScratchCodes) – checks TOTP or scratch codes
 *
 * We mock ./utils.mjs (the bootstrapped singleton) to avoid side effects.
 * @otplib/preset-default and qrcode are used as-is; they are pure libraries
 * with no I/O at load time.
 *
 * For verify(), we generate a real TOTP token from the authenticator so the
 * TOTP path is tested end-to-end.  For the scratch-code path, we use the real
 * hash() from #shared/crypto and pre-compute the expected hash value.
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
  info:  mock.fn(),
  warn:  mock.fn(),
  error: mock.fn(),
}

const mockUtils = {
  getSettings: mock.fn((path, dflt) => dflt ?? 'Test Cluster'),
}

mock.module('../../src/lib/utils.mjs', {
  namedExports: { utils: mockUtils, log: mockLog },
})

const { mfa } = await import('../../src/lib/mfa.mjs')

/*
 * Load these after the module under test so mocks are in place first.
 * @otplib/preset-default is a transitive dep of mfa.mjs — we import it here
 * only to generate valid test tokens; the API package installs it.
 */
const { authenticator } = await import('@otplib/preset-default')
const { hash }          = await import('#shared/crypto')


/*
 * mfa.verify — TOTP path
 */
describe('mfa.verify: TOTP', () => {
  it('returns [true, scratchCodes] when the TOTP token is valid', async () => {
    const secret = authenticator.generateSecret()
    const token  = authenticator.generate(secret)
    const [ok, remaining] = await mfa.verify(token, secret, [])
    assert.equal(ok, true)
    assert.deepEqual(remaining, [])
  })

  it('preserves the scratch-code list on a successful TOTP check', async () => {
    const secret = authenticator.generateSecret()
    const token  = authenticator.generate(secret)
    const codes  = ['hashed-code-1', 'hashed-code-2']
    const [ok, remaining] = await mfa.verify(token, secret, codes)
    assert.equal(ok, true)
    assert.deepEqual(remaining, codes)
  })

  it('returns [false, scratchCodes] when the TOTP token is invalid', async () => {
    const secret = authenticator.generateSecret()
    const [ok, remaining] = await mfa.verify('000000', secret, [])
    assert.equal(ok, false)
    assert.deepEqual(remaining, [])
  })

  it('returns [false, []] when hashedScratchCodes is undefined', async () => {
    const secret = authenticator.generateSecret()
    const [ok, remaining] = await mfa.verify('000000', secret, undefined)
    assert.equal(ok, false)
    assert.deepEqual(remaining, [])
  })
})


/*
 * mfa.verify — scratch-code path
 * (TOTP is deliberately invalid so the function falls through to scratch codes)
 */
describe('mfa.verify: scratch codes', () => {
  it('returns [true, remaining] when the token matches a scratch code', async () => {
    const secret     = authenticator.generateSecret()
    const scratchToken = '123456'
    const hashed     = await hash(scratchToken)   // same hash the function uses
    const codes      = [hashed, 'some-other-code']

    const [ok, remaining] = await mfa.verify(scratchToken, secret, codes)
    assert.equal(ok, true)
    // The used scratch code must be removed
    assert.ok(!remaining.includes(hashed))
    assert.ok(remaining.includes('some-other-code'))
  })

  it('consumes exactly one scratch code on use', async () => {
    const secret = authenticator.generateSecret()
    const token  = 'scratch-token'
    const hashed = await hash(token)
    const codes  = [hashed]

    const [ok, remaining] = await mfa.verify(token, secret, codes)
    assert.equal(ok, true)
    assert.equal(remaining.length, 0)
  })

  it('returns [false, codes] when no scratch code matches', async () => {
    const secret = authenticator.generateSecret()
    const codes  = ['unrelated-hash-1', 'unrelated-hash-2']
    const [ok, remaining] = await mfa.verify('wrong', secret, codes)
    assert.equal(ok, false)
    assert.deepEqual(remaining, codes)
  })

  it('skips scratch-code check when the list is empty', async () => {
    const secret = authenticator.generateSecret()
    const [ok] = await mfa.verify('000000', secret, [])
    assert.equal(ok, false)
  })
})


/*
 * mfa.enroll
 */
describe('mfa.enroll', () => {
  it('returns an object with secret, otpauth, and qrcode', async () => {
    const result = await mfa.enroll('testuser')
    assert.ok('secret'   in result)
    assert.ok('otpauth'  in result)
    assert.ok('qrcode'   in result)
  })

  it('otpauth is a valid otpauth:// URI', async () => {
    const { otpauth } = await mfa.enroll('testuser')
    assert.match(otpauth, /^otpauth:\/\/totp\//)
  })

  it('the secret can be used to generate a verifiable token', async () => {
    const { secret } = await mfa.enroll('testuser')
    const token = authenticator.generate(secret)
    const [ok] = await mfa.verify(token, secret, [])
    assert.equal(ok, true)
  })

  it('qrcode is an SVG string with class="qrcode"', async () => {
    const { qrcode: svg } = await mfa.enroll('testuser')
    assert.ok(typeof svg === 'string')
    assert.ok(svg.includes('class="qrcode"'))
  })

  it('SVG uses currentColor instead of the hardcoded dark colour', async () => {
    const { qrcode: svg } = await mfa.enroll('testuser')
    assert.ok(svg.includes('currentColor'))
    assert.ok(!svg.includes('#AAAAAA'))
  })
})
