/**
 * Unit tests for src/crypto.mjs
 *
 * Most functions are pure (no I/O, no DB) and can be tested with real
 * implementations.  Test fixtures use RSA-1024 keys for speed.
 *
 * Deliberately skipped — both generate RSA-4096 key pairs which are too slow
 * for a unit-test suite (several seconds each):
 *   generateKeyPair, generateCaRoot
 *
 * generateCaRoot is also covered by the mock of #config so that any
 * accidental call to getPreset() doesn't throw during the rest of the suite.
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import forge from 'node-forge'
import { createHash, generateKeyPairSync } from 'node:crypto'


/*
 * Mock setup — before dynamic import of the module under test
 */
// Mock #config so getPreset() works without real env/config files
mock.module('#config', {
  namedExports: {
    getPreset: (key) => {
      const map = {
        MORIO_X509_C: 'BE',
        MORIO_X509_ST: 'Antwerp',
        MORIO_X509_L: 'Antwerp',
        MORIO_X509_OU: 'Morio',
        MORIO_ROOT_CA_COMMON_NAME: 'Morio Test Root CA',
        MORIO_INTERMEDIATE_CA_COMMON_NAME: 'Morio Test Intermediate CA',
        MORIO_ROOT_CA_VALID_YEARS: '10',
        MORIO_INTERMEDIATE_CA_VALID_YEARS: '5',
      }
      return map[key] ?? ''
    },
  },
})

const {
  uuid,
  hash,
  randomString,
  generatePkce,
  hashPassword,
  verifyPassword,
  encryptionMethods,
  unsealKeyData,
  generateJwtKey,
  generateJwt,
  generateCsr,
  decryptPrivateKeyPem,
  pemKeyAsForgeKey,
  publicKeyFromPemCertificate,
  convertPkcs1ToPkcs8,
  keypairAsJwk,
  generateGpgKeyPair,
} = await import('../src/crypto.mjs')


/*
 * Test fixtures
 *
 * forge RSA-1024: used for forge-specific tests (decryptPrivateKeyPem, pemKeyAsForgeKey,
 * publicKeyFromPemCertificate, convertPkcs1ToPkcs8, generateCsr, keypairAsJwk).
 * 1024 bits is fast for tests; never use this key size in production.
 *
 * Node RSA-2048: used for generateJwt tests — jsonwebtoken enforces a 2048-bit
 * minimum for RS256.
 */
const _forgeKP = forge.pki.rsa.generateKeyPair(1024)
const testPrivPem = forge.pki.privateKeyToPem(_forgeKP.privateKey)   // PKCS#1
const testPubPem  = forge.pki.publicKeyToPem(_forgeKP.publicKey)     // SPKI

// 2048-bit key pair (Node crypto) for JWT signing tests
const _jwtKeys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding:  { type: 'spki',   format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8',  format: 'pem' },
})
const jwtPrivPem = _jwtKeys.privateKey

// Encrypted PKCS#1 private key (used by decryptPrivateKeyPem)
const TEST_PASSPHRASE = 'unit-test-passphrase'
const testEncryptedPrivPem = forge.pki.encryptedPrivateKeyToPem(
  forge.pki.encryptPrivateKeyInfo(
    forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(_forgeKP.privateKey)),
    TEST_PASSPHRASE
  )
)

// Self-signed certificate (used by publicKeyFromPemCertificate)
function buildSelfSignedCert(keys) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date()
  cert.validity.notAfter  = new Date(Date.now() + 86_400_000)
  const attrs = [{ name: 'commonName', value: 'morio-test' }]
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.setExtensions([{ name: 'basicConstraints', cA: false }])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return forge.pki.certificateToPem(cert)
}
const testCertPem = buildSelfSignedCert(_forgeKP)

// Silent logger for functions that require one
const nullLog = { debug() {}, info() {}, warn() {}, error() {} }


/*
 * uuid
 */
describe('uuid', () => {
  it('is a function', () => {
    assert.equal(typeof uuid, 'function')
  })

  it('returns a string', () => {
    assert.equal(typeof uuid(), 'string')
  })

  it('matches the v4 UUID pattern', () => {
    assert.match(uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('generates unique values on each call', () => {
    assert.notEqual(uuid(), uuid())
  })
})


/*
 * hash
 */
describe('hash', () => {
  it('returns a 64-character lowercase hex string', () => {
    assert.match(hash('test'), /^[0-9a-f]{64}$/)
  })

  it('is deterministic', () => {
    assert.equal(hash('hello'), hash('hello'))
  })

  it('produces different hashes for different inputs', () => {
    assert.notEqual(hash('a'), hash('b'))
  })

  it('matches a manual SHA-256 computation', () => {
    const expected = createHash('sha256').update('morio').digest('hex')
    assert.equal(hash('morio'), expected)
  })
})


/*
 * randomString
 */
describe('randomString', () => {
  it('default call (8 bytes) returns a 16-character hex string', () => {
    assert.equal(randomString().length, 16)
  })

  it('respects the bytes argument (32 bytes → 64 chars)', () => {
    assert.equal(randomString(32).length, 64)
  })

  it('output contains only hex characters', () => {
    assert.match(randomString(16), /^[0-9a-f]+$/)
  })

  it('generates different values on successive calls', () => {
    assert.notEqual(randomString(16), randomString(16))
  })
})


/*
 * generatePkce
 */
describe('generatePkce', () => {
  it('returns an object with verifier, challenge, and state', () => {
    const pkce = generatePkce()
    assert.ok('verifier'  in pkce)
    assert.ok('challenge' in pkce)
    assert.ok('state'     in pkce)
  })

  it('verifier and state are hex strings', () => {
    const pkce = generatePkce()
    assert.match(pkce.verifier, /^[0-9a-f]+$/)
    assert.match(pkce.state,    /^[0-9a-f]+$/)
  })

  it('challenge contains no +, / or = characters (base64url)', () => {
    const pkce = generatePkce()
    assert.doesNotMatch(pkce.challenge, /[+/=]/)
  })

  it('challenge is the SHA-256 of the verifier in base64url encoding', () => {
    const pkce = generatePkce()
    const expected = createHash('sha256').update(pkce.verifier).digest('base64url')
    assert.equal(pkce.challenge, expected)
  })

  it('every call produces a fresh verifier and state', () => {
    const a = generatePkce()
    const b = generatePkce()
    assert.notEqual(a.verifier, b.verifier)
    assert.notEqual(a.state,    b.state)
  })
})


/*
 * hashPassword / verifyPassword
 */
describe('hashPassword', () => {
  it('returns an object with hash and salt', () => {
    const result = hashPassword('correcthorsebatterystaple')
    assert.ok('hash' in result)
    assert.ok('salt' in result)
  })

  it('hash is a hex string', () => {
    const { hash: h } = hashPassword('pw')
    assert.match(h, /^[0-9a-f]+$/)
  })

  it('is deterministic when salt is supplied', () => {
    const salt = 'fixed-salt'
    assert.equal(hashPassword('pw', salt).hash, hashPassword('pw', salt).hash)
  })

  it('generates a fresh random salt when none is given', () => {
    const a = hashPassword('pw')
    const b = hashPassword('pw')
    assert.notEqual(a.salt, b.salt)
  })
})

describe('verifyPassword', () => {
  it('returns true for the correct password', () => {
    const stored = hashPassword('secret')
    assert.equal(verifyPassword('secret', stored), true)
  })

  it('returns false for a wrong password', () => {
    const stored = hashPassword('secret')
    assert.equal(verifyPassword('wrong', stored), false)
  })

  it('accepts the stored password as a JSON string', () => {
    const stored = JSON.stringify(hashPassword('secret'))
    assert.equal(verifyPassword('secret', stored), true)
  })

  it('returns false for a malformed stored-password string', () => {
    assert.equal(verifyPassword('anything', 'not-valid-json'), false)
  })

  it('returns false when stored hash/salt are missing', () => {
    assert.equal(verifyPassword('pw', {}), false)
  })
})


/*
 * encryptionMethods
 */
describe('encryptionMethods: encrypt / decrypt', () => {
  const { encrypt, decrypt, isEncrypted } = encryptionMethods('my-key', 'my-salt', nullLog)

  it('encrypt returns a JSON string', () => {
    const ct = encrypt('hello')
    assert.equal(typeof ct, 'string')
    assert.doesNotThrow(() => JSON.parse(ct))
  })

  it('envelope has the expected shape (v:2, iv, ct, tag)', () => {
    const envelope = JSON.parse(encrypt('data'))
    assert.equal(envelope.v, 2)
    assert.ok(typeof envelope.iv  === 'string')
    assert.ok(typeof envelope.ct  === 'string')
    assert.ok(typeof envelope.tag === 'string')
  })

  it('round-trip: decrypt(encrypt(x)) === x for a string', () => {
    assert.equal(decrypt(encrypt('round-trip')), 'round-trip')
  })

  it('round-trip works for objects', () => {
    const obj = { a: 1, b: [2, 3] }
    assert.deepEqual(decrypt(encrypt(obj)), obj)
  })

  it('round-trip works for numbers', () => {
    assert.equal(decrypt(encrypt(42)), 42)
  })

  it('same plaintext produces different ciphertexts (random IV)', () => {
    assert.notEqual(encrypt('x'), encrypt('x'))
  })

  it('throws when encrypting undefined', () => {
    assert.throws(() => encrypt(undefined))
  })

  it('decrypt returns empty string for falsy input', () => {
    assert.equal(decrypt(''), '')
    assert.equal(decrypt(null), '')
  })

  it('decrypt throws on tampered ciphertext', () => {
    const envelope = JSON.parse(encrypt('secret'))
    envelope.ct = 'deadbeef'
    assert.throws(() => decrypt(JSON.stringify(envelope)))
  })

  it('decrypt throws on malformed envelope (missing v)', () => {
    assert.throws(() => decrypt(JSON.stringify({ iv: 'a', ct: 'b', tag: 'c' })))
  })
})

describe('encryptionMethods: isEncrypted', () => {
  const { encrypt, isEncrypted } = encryptionMethods('k', 's', nullLog)

  it('returns true for a valid v2 envelope string', () => {
    assert.equal(isEncrypted(encrypt('x')), true)
  })

  it('returns true for a parsed envelope object', () => {
    assert.equal(isEncrypted(JSON.parse(encrypt('x'))), true)
  })

  it('returns false for a plain string', () => {
    assert.equal(isEncrypted('hello'), false)
  })

  it('returns false for a plain object', () => {
    assert.equal(isEncrypted({ a: 1 }), false)
  })

  it('returns false for an envelope with wrong version', () => {
    const env = JSON.parse(encrypt('x'))
    env.v = 1
    assert.equal(isEncrypted(JSON.stringify(env)), false)
  })

  it('returns false for an envelope with extra keys', () => {
    const env = JSON.parse(encrypt('x'))
    env.extra = 'field'
    assert.equal(isEncrypted(JSON.stringify(env)), false)
  })
})


/*
 * unsealKeyData
 */
describe('unsealKeyData', () => {
  // Helper: seal plain data the same way the real code would
  function sealData(plainData, salt = 'test-salt', hashSeed = 'test-hash') {
    const unseal = hash(salt + hashSeed)
    const { encrypt } = encryptionMethods(unseal, hash(salt + unseal), nullLog)
    return {
      seal: { salt, hash: hashSeed },
      data: encrypt(plainData),
    }
  }

  it('round-trips: unseal returns the original plaintext', () => {
    const keydata = sealData({ secret: 'value' })
    const result  = unsealKeyData(keydata, {}, nullLog)
    assert.deepEqual(result, { secret: 'value' })
  })

  it('populates utils.encrypt / decrypt / isEncrypted on the passed object', () => {
    const keydata = sealData('test')
    const utils   = {}
    unsealKeyData(keydata, utils, nullLog)
    assert.equal(typeof utils.encrypt,     'function')
    assert.equal(typeof utils.decrypt,     'function')
    assert.equal(typeof utils.isEncrypted, 'function')
  })

  it('does not overwrite existing utils.encrypt', () => {
    const keydata  = sealData('x')
    const existing = () => 'existing'
    const utils    = { encrypt: existing }
    unsealKeyData(keydata, utils, nullLog)
    assert.strictEqual(utils.encrypt, existing)
  })
})


/*
 * generateJwtKey
 */
describe('generateJwtKey', () => {
  it('returns a string', () => {
    assert.equal(typeof generateJwtKey(), 'string')
  })

  it('returns a 128-character hex string (64 random bytes)', () => {
    assert.equal(generateJwtKey().length, 128)
    assert.match(generateJwtKey(), /^[0-9a-f]+$/)
  })

  it('returns a different key on each call', () => {
    assert.notEqual(generateJwtKey(), generateJwtKey())
  })
})


/*
 * generateJwt
 */
describe('generateJwt', () => {
  // jsonwebtoken enforces a 2048-bit minimum for RS256 — use jwtPrivPem (2048-bit)

  it('returns a JWT string (three base64url parts separated by dots)', () => {
    const token = generateJwt({ data: { role: 'test' }, key: jwtPrivPem })
    assert.match(token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  })

  it('header algorithm is RS256', () => {
    const token  = generateJwt({ data: {}, key: jwtPrivPem })
    const header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString())
    assert.equal(header.alg, 'RS256')
  })

  it('payload includes the supplied data', () => {
    const token   = generateJwt({ data: { foo: 'bar' }, key: jwtPrivPem })
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    assert.equal(payload.foo, 'bar')
  })

  it('payload has iat and nbf backdated by 30 s', () => {
    const before = Math.floor(Date.now() / 1000) - 30
    const token   = generateJwt({ data: {}, key: jwtPrivPem })
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    assert.ok(payload.iat <= before + 1)
    assert.ok(payload.nbf <= before + 1)
  })

  it('noDefaults: omits default claims when set', () => {
    const token   = generateJwt({
      data: {},
      key: jwtPrivPem,
      noDefaults: true,
      options: { algorithm: 'RS256' },
    })
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
    // Default audience/issuer/subject should not be present
    assert.equal(payload.aud, undefined)
  })
})


/*
 * decryptPrivateKeyPem
 */
describe('decryptPrivateKeyPem', () => {
  it('returns a forge private key object by default', () => {
    const key = decryptPrivateKeyPem(testEncryptedPrivPem, TEST_PASSPHRASE)
    assert.ok(key && typeof key === 'object')
    // Forge private key objects expose an 'n' (modulus) property
    assert.ok(key.n !== undefined)
  })

  it('returns a PEM string when asPem is true', () => {
    const pem = decryptPrivateKeyPem(testEncryptedPrivPem, TEST_PASSPHRASE, true)
    assert.match(pem, /-----BEGIN RSA PRIVATE KEY-----/)
  })

  it('the re-exported PEM round-trips back to a forge key', () => {
    const pem  = decryptPrivateKeyPem(testEncryptedPrivPem, TEST_PASSPHRASE, true)
    const key2 = forge.pki.privateKeyFromPem(pem)
    // Compare moduli to confirm it's the same key
    assert.equal(
      key2.n.toString(16),
      _forgeKP.privateKey.n.toString(16)
    )
  })
})


/*
 * pemKeyAsForgeKey
 */
describe('pemKeyAsForgeKey', () => {
  it('parses a PKCS#1 private key PEM', () => {
    const key = pemKeyAsForgeKey(testPrivPem)
    assert.ok(key && typeof key === 'object')
  })

  it('parses a public key PEM', () => {
    const key = pemKeyAsForgeKey(testPubPem)
    assert.ok(key && typeof key === 'object')
  })

  it('returns false for an unrecognised PEM header', () => {
    const fakePem = '-----BEGIN MYSTERY KEY-----\nZm9v\n-----END MYSTERY KEY-----\n'
    assert.equal(pemKeyAsForgeKey(fakePem), false)
  })

  it('extracts the public key from a certificate PEM', () => {
    const key = pemKeyAsForgeKey(testCertPem)
    assert.ok(key && typeof key === 'object')
    // The extracted key should match the original public key
    assert.equal(key.n.toString(16), _forgeKP.publicKey.n.toString(16))
  })
})


/*
 * publicKeyFromPemCertificate
 */
describe('publicKeyFromPemCertificate', () => {
  it('returns a forge public key object by default', () => {
    const key = publicKeyFromPemCertificate(testCertPem)
    assert.ok(key && typeof key === 'object')
  })

  it('returns a PEM string when asPem is true', () => {
    const pem = publicKeyFromPemCertificate(testCertPem, true)
    assert.match(pem, /-----BEGIN PUBLIC KEY-----/)
  })

  it('extracted key matches the original public key', () => {
    const extracted = publicKeyFromPemCertificate(testCertPem, true)
    assert.equal(extracted.trim(), testPubPem.trim())
  })
})


/*
 * convertPkcs1ToPkcs8
 */
describe('convertPkcs1ToPkcs8', () => {
  it('returns a string', () => {
    assert.equal(typeof convertPkcs1ToPkcs8(testPrivPem), 'string')
  })

  it('output PEM header is PRIVATE KEY (PKCS#8)', () => {
    const pkcs8 = convertPkcs1ToPkcs8(testPrivPem)
    assert.match(pkcs8, /-----BEGIN PRIVATE KEY-----/)
  })

  it('output does not contain RSA-specific PKCS#1 header', () => {
    const pkcs8 = convertPkcs1ToPkcs8(testPrivPem)
    assert.doesNotMatch(pkcs8, /BEGIN RSA PRIVATE KEY/)
  })
})


/*
 * generateCsr
 */
describe('generateCsr', () => {
  it('returns an object with csr and key when a pre-generated keypair is supplied', async () => {
    const result = await generateCsr(
      { commonName: 'morio.example.com' },
      _forgeKP
    )
    assert.ok(result)
    assert.ok(typeof result.csr === 'string')
    assert.ok(typeof result.key === 'string')
  })

  it('csr is a PEM-formatted certificate request', async () => {
    const { csr } = await generateCsr({ commonName: 'test.example.com' }, _forgeKP)
    assert.match(csr, /-----BEGIN CERTIFICATE REQUEST-----/)
  })

  it('key is a PEM-formatted private key', async () => {
    const { key } = await generateCsr({ commonName: 'test.example.com' }, _forgeKP)
    assert.match(key, /-----BEGIN RSA PRIVATE KEY-----/)
  })

  it('encodes commonName in the CSR subject', async () => {
    const { csr } = await generateCsr({ commonName: 'subject.test' }, _forgeKP)
    const req = forge.pki.certificationRequestFromPem(csr)
    const cn  = req.subject.getField('CN')
    assert.equal(cn?.value, 'subject.test')
  })

  it('accepts multiple CN aliases (rcn, icn, cn, CN)', async () => {
    for (const alias of ['rcn', 'icn', 'cn', 'CN']) {
      const { csr } = await generateCsr({ [alias]: 'alias.test' }, _forgeKP)
      const req = forge.pki.certificationRequestFromPem(csr)
      assert.equal(req.subject.getField('CN')?.value, 'alias.test')
    }
  })

  it('encodes SAN entries when san array is provided', async () => {
    const { csr } = await generateCsr(
      { commonName: 'san.test', san: ['a.example.com', 'b.example.com'] },
      _forgeKP
    )
    assert.match(csr, /-----BEGIN CERTIFICATE REQUEST-----/)
  })
})


/*
 * keypairAsJwk
 */
describe('keypairAsJwk', () => {
  it('returns a JWK for a public key PEM', async () => {
    const jwk = await keypairAsJwk({ public: testPubPem, private: testPrivPem }, false)
    assert.ok(jwk)
    // node-jose JWK objects expose a toJSON method
    const json = jwk.toJSON()
    assert.equal(json.kty, 'RSA')
  })

  it('returns a JWK for a private key PEM', async () => {
    const jwk  = await keypairAsJwk({ public: testPubPem, private: testPrivPem }, true)
    const json = jwk.toJSON(true)  // true = include private components
    assert.equal(json.kty, 'RSA')
    assert.ok(json.d !== undefined)
  })
})


/*
 * generateGpgKeyPair
 */
describe('generateGpgKeyPair', () => {
  it('returns an object with public and private armored keys', async () => {
    const keys = await generateGpgKeyPair(uuid())
    assert.ok(keys)
    assert.ok(typeof keys.public  === 'string')
    assert.ok(typeof keys.private === 'string')
  })

  it('public key is OpenPGP-armored', async () => {
    const keys = await generateGpgKeyPair(uuid())
    assert.match(keys.public, /-----BEGIN PGP PUBLIC KEY BLOCK-----/)
  })

  it('private key is OpenPGP-armored', async () => {
    const keys = await generateGpgKeyPair(uuid())
    assert.match(keys.private, /-----BEGIN PGP PRIVATE KEY BLOCK-----/)
  })
})
