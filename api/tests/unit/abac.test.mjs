/**
 * Unit tests for src/abac.mjs
 *
 * abac.mjs exports:
 *   checkAccessPolicy(context, policy)  – public API
 *   matchPattern(contextValue, pattern, negate, isArray)  – unit-testable internals
 *   matchOr(contextValue, conditions, isArray)
 *   matchAnd(contextValue, conditions, isArray)
 *
 * ruleMatches and matchCondition remain private; they are fully exercised
 * through checkAccessPolicy.
 *
 * The only external dependency is { log } from './lib/utils.mjs', which we
 * mock to keep tests hermetic and to assert that warnings are emitted for
 * invalid policy structures.
 *
 * Security note — two behaviours are explicitly documented by the tests:
 *
 *  1. First-match-wins: rule evaluation stops at the first matching rule.
 *     The ORDER in which rules appear in the policy object matters; tests
 *     below verify this so any future refactor cannot accidentally change it.
 *
 *  2. Empty 'when' block ({}): a rule with no conditions is a catch-all and
 *     matches every request.  This is intentional but must be understood.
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

mock.module('../../src/lib/utils.mjs', {
  namedExports: { log: mockLog },
})

const { checkAccessPolicy, matchPattern, matchOr, matchAnd } = await import('../../src/abac.mjs')

/*
 * Helpers
 */

// Build a request context, with sensible defaults that can be overridden
const ctx = (overrides = {}) => ({
  url: '/api/status',
  method: 'GET',
  role: 'user',
  user: 'alice',
  provider: 'local',
  labels: [],
  ...overrides,
})

// Build a single-rule policy
const oneRule = (when, then = 'allow') => ({ rule: { when, then } })

/*
 * checkAccessPolicy — input validation
 */
describe('checkAccessPolicy: null / empty policy', () => {
  it('returns null for a null policy', () => {
    assert.equal(checkAccessPolicy(ctx(), null), null)
  })

  it('returns null for an undefined policy', () => {
    assert.equal(checkAccessPolicy(ctx(), undefined), null)
  })

  it('returns null for a non-object policy', () => {
    assert.equal(checkAccessPolicy(ctx(), 'allow'), null)
    assert.equal(checkAccessPolicy(ctx(), 42), null)
  })

  it('returns null for an empty policy object (no rules)', () => {
    assert.equal(checkAccessPolicy(ctx(), {}), null)
  })

  it('returns null when no rule matches the context', () => {
    const policy = oneRule({ role: 'root' }, 'allow') // only root matches
    assert.equal(checkAccessPolicy(ctx({ role: 'user' }), policy), null)
  })
})

/*
 * checkAccessPolicy — allow / deny outcomes
 */
describe('checkAccessPolicy: allow and deny outcomes', () => {
  it('returns true when the matching rule has then: "allow"', () => {
    assert.equal(checkAccessPolicy(ctx(), oneRule({ role: 'user' }, 'allow')), true)
  })

  it('returns false when the matching rule has then: "deny"', () => {
    assert.equal(checkAccessPolicy(ctx(), oneRule({ role: 'user' }, 'deny')), false)
  })

  it('"then" is case-insensitive: ALLOW, Allow, allow all produce true', () => {
    for (const val of ['ALLOW', 'Allow', 'allow']) {
      assert.equal(
        checkAccessPolicy(ctx(), oneRule({ role: 'user' }, val)),
        true,
        `Failed for then="${val}"`
      )
    }
  })

  it('"then" is case-insensitive: DENY, Deny, deny all produce false', () => {
    for (const val of ['DENY', 'Deny', 'deny']) {
      assert.equal(
        checkAccessPolicy(ctx(), oneRule({ role: 'user' }, val)),
        false,
        `Failed for then="${val}"`
      )
    }
  })
})

/*
 * checkAccessPolicy — first-match-wins ordering (SECURITY CRITICAL)
 */
describe('checkAccessPolicy: first-match-wins ordering', () => {
  it('allow rule before deny rule → returns true', () => {
    const policy = {
      permit: { when: { role: 'user' }, then: 'allow' },
      block: { when: { role: 'user' }, then: 'deny' },
    }
    assert.equal(checkAccessPolicy(ctx(), policy), true)
  })

  it('deny rule before allow rule → returns false', () => {
    const policy = {
      block: { when: { role: 'user' }, then: 'deny' },
      permit: { when: { role: 'user' }, then: 'allow' },
    }
    assert.equal(checkAccessPolicy(ctx(), policy), false)
  })

  it('non-matching rule followed by matching rule → second rule applies', () => {
    const policy = {
      admin_only: { when: { role: 'root' }, then: 'deny' },
      users: { when: { role: 'user' }, then: 'allow' },
    }
    assert.equal(checkAccessPolicy(ctx({ role: 'user' }), policy), true)
  })

  it('catch-all deny at end blocks requests not matched earlier', () => {
    const policy = {
      admins: { when: { role: 'root' }, then: 'allow' },
      catch_all: { when: {}, then: 'deny' },
    }
    assert.equal(checkAccessPolicy(ctx({ role: 'user' }), policy), false)
  })
})

/*
 * checkAccessPolicy — invalid rule handling
 */
describe('checkAccessPolicy: invalid rule handling', () => {
  it('skips a rule with no "then" key and continues to the next rule', () => {
    mockLog.warn.mock.resetCalls()
    const policy = {
      broken: { when: { role: 'user' } }, // no then → .toLowerCase() throws
      working: { when: { role: 'user' }, then: 'allow' },
    }
    assert.equal(checkAccessPolicy(ctx(), policy), true)
    assert.equal(mockLog.warn.mock.callCount(), 1)
  })

  it('skips a rule whose "then" is not a string and continues', () => {
    mockLog.warn.mock.resetCalls()
    const policy = {
      broken: { when: { role: 'user' }, then: 42 },
      working: { when: { role: 'user' }, then: 'deny' },
    }
    assert.equal(checkAccessPolicy(ctx(), policy), false)
    assert.ok(mockLog.warn.mock.callCount() >= 1)
  })

  it('warns about unknown keys in the "when" block', () => {
    mockLog.warn.mock.resetCalls()
    const policy = oneRule({ role: 'user', typo_key: 'oops' }, 'allow')
    checkAccessPolicy(ctx(), policy)
    assert.equal(mockLog.warn.mock.callCount(), 1)
    const msg = mockLog.warn.mock.calls[0].arguments[0]
    assert.ok(msg.includes('typo_key'))
  })

  it('unknown "when" keys are ignored (do not prevent the rule matching)', () => {
    const policy = oneRule({ role: 'user', unknown: 'ignored' }, 'allow')
    assert.equal(checkAccessPolicy(ctx(), policy), true)
  })
})

/*
 * 'when' block: empty object is a catch-all (SECURITY NOTE)
 *
 * A rule with when: {} has NO conditions, so every request matches it.
 * This is intentional (useful as a terminal catch-all rule), but must be
 * understood by anyone writing policies.
 */
describe('checkAccessPolicy: empty when block is a catch-all', () => {
  it('a rule with when: {} matches any request and returns its then value', () => {
    assert.equal(checkAccessPolicy(ctx(), oneRule({}, 'allow')), true)
    assert.equal(checkAccessPolicy(ctx(), oneRule({}, 'deny')), false)
  })

  it('when: {} matches even when the context has unusual values', () => {
    const weirdCtx = ctx({ role: 'unknown', url: '/very/deep/path', labels: ['x'] })
    assert.equal(checkAccessPolicy(weirdCtx, oneRule({}, 'deny')), false)
  })
})

/*
 * 'when' block: individual condition fields
 */
describe('checkAccessPolicy: url condition', () => {
  it('matches when url equals the context url', () => {
    assert.equal(
      checkAccessPolicy(ctx({ url: '/api/login' }), oneRule({ url: '/api/login' })),
      true
    )
  })

  it('does not match when url differs', () => {
    assert.equal(
      checkAccessPolicy(ctx({ url: '/api/other' }), oneRule({ url: '/api/login' })),
      null
    )
  })
})

describe('checkAccessPolicy: method condition', () => {
  it('matches when method equals the context method', () => {
    assert.equal(checkAccessPolicy(ctx({ method: 'POST' }), oneRule({ method: 'POST' })), true)
  })

  it('does not match when method differs', () => {
    assert.equal(checkAccessPolicy(ctx({ method: 'GET' }), oneRule({ method: 'POST' })), null)
  })
})

describe('checkAccessPolicy: role condition', () => {
  it('matches when role equals the context role', () => {
    assert.equal(checkAccessPolicy(ctx({ role: 'root' }), oneRule({ role: 'root' })), true)
  })

  it('does not match when role differs', () => {
    assert.equal(checkAccessPolicy(ctx({ role: 'user' }), oneRule({ role: 'root' })), null)
  })
})

describe('checkAccessPolicy: user condition', () => {
  it('matches when user equals the context user', () => {
    assert.equal(checkAccessPolicy(ctx({ user: 'bob' }), oneRule({ user: 'bob' })), true)
  })

  it('does not match when user differs', () => {
    assert.equal(checkAccessPolicy(ctx({ user: 'alice' }), oneRule({ user: 'bob' })), null)
  })
})

describe('checkAccessPolicy: provider condition', () => {
  it('matches when provider equals the context provider', () => {
    assert.equal(checkAccessPolicy(ctx({ provider: 'ldap' }), oneRule({ provider: 'ldap' })), true)
  })

  it('does not match when provider differs', () => {
    assert.equal(checkAccessPolicy(ctx({ provider: 'local' }), oneRule({ provider: 'ldap' })), null)
  })
})

describe('checkAccessPolicy: label condition', () => {
  it('matches when the label is present in context.labels', () => {
    const c = ctx({ labels: ['beta', 'internal'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: 'beta' })), true)
  })

  it('does not match when the label is absent from context.labels', () => {
    const c = ctx({ labels: ['internal'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: 'beta' })), null)
  })

  it('does not match when labels is an empty array', () => {
    const c = ctx({ labels: [] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: 'beta' })), null)
  })
})

describe('checkAccessPolicy: multiple conditions (AND logic)', () => {
  it('matches when ALL conditions hold', () => {
    const c = ctx({ role: 'user', method: 'GET', provider: 'local' })
    assert.equal(
      checkAccessPolicy(c, oneRule({ role: 'user', method: 'GET', provider: 'local' })),
      true
    )
  })

  it('does not match when ANY condition fails', () => {
    const c = ctx({ role: 'user', method: 'POST' })
    assert.equal(checkAccessPolicy(c, oneRule({ role: 'user', method: 'GET' })), null)
  })
})

/*
 * Pattern matchers: is / is_not
 */
describe('pattern matcher: is', () => {
  it('matches when value equals pattern.is', () => {
    assert.equal(checkAccessPolicy(ctx({ role: 'root' }), oneRule({ role: { is: 'root' } })), true)
  })

  it('does not match when value differs from pattern.is', () => {
    assert.equal(checkAccessPolicy(ctx({ role: 'user' }), oneRule({ role: { is: 'root' } })), null)
  })
})

describe('pattern matcher: is_not', () => {
  it('matches when value differs from pattern.is_not', () => {
    assert.equal(
      checkAccessPolicy(ctx({ role: 'user' }), oneRule({ role: { is_not: 'root' } })),
      true
    )
  })

  it('does not match when value equals pattern.is_not', () => {
    assert.equal(
      checkAccessPolicy(ctx({ role: 'root' }), oneRule({ role: { is_not: 'root' } })),
      null
    )
  })
})

/*
 * Pattern matchers: glob / glob_not
 */
describe('pattern matcher: glob', () => {
  it('matches a url against a glob pattern', () => {
    const c = ctx({ url: '/api/v1/accounts/alice' })
    assert.equal(checkAccessPolicy(c, oneRule({ url: { glob: '/api/v1/accounts/*' } })), true)
  })

  it('does not match when the url falls outside the glob', () => {
    const c = ctx({ url: '/api/v1/settings' })
    assert.equal(checkAccessPolicy(c, oneRule({ url: { glob: '/api/v1/accounts/*' } })), null)
  })
})

describe('pattern matcher: glob_not', () => {
  it('matches when the value does NOT match the glob', () => {
    const c = ctx({ url: '/api/v1/settings' })
    assert.equal(checkAccessPolicy(c, oneRule({ url: { glob_not: '/api/v1/accounts/*' } })), true)
  })

  it('does not match when the value matches the glob', () => {
    const c = ctx({ url: '/api/v1/accounts/alice' })
    assert.equal(checkAccessPolicy(c, oneRule({ url: { glob_not: '/api/v1/accounts/*' } })), null)
  })
})

/*
 * Pattern matchers: regex / regex_not
 */
describe('pattern matcher: regex', () => {
  it('matches when the value satisfies the regex', () => {
    const c = ctx({ user: 'svc-deploy-01' })
    assert.equal(checkAccessPolicy(c, oneRule({ user: { regex: '^svc-' } })), true)
  })

  it('does not match when the value does not satisfy the regex', () => {
    const c = ctx({ user: 'alice' })
    assert.equal(checkAccessPolicy(c, oneRule({ user: { regex: '^svc-' } })), null)
  })

  it('does not match (returns false) when the regex is invalid — fails closed', () => {
    // An invalid regex pattern must fail closed (deny), never accidentally allow
    const c = ctx({ role: 'user' })
    assert.equal(checkAccessPolicy(c, oneRule({ role: { regex: '[invalid' } }, 'allow')), null)
  })
})

describe('pattern matcher: regex_not', () => {
  it('matches when the value does NOT satisfy the regex', () => {
    const c = ctx({ user: 'alice' })
    assert.equal(checkAccessPolicy(c, oneRule({ user: { regex_not: '^svc-' } })), true)
  })

  it('does not match when the value satisfies the regex', () => {
    const c = ctx({ user: 'svc-deploy-01' })
    assert.equal(checkAccessPolicy(c, oneRule({ user: { regex_not: '^svc-' } })), null)
  })
})

/*
 * Logical operators: or
 */
describe('logical operator: or', () => {
  it('matches when at least one value in the or list equals the context value', () => {
    const c = ctx({ role: 'manager' })
    assert.equal(
      checkAccessPolicy(c, oneRule({ role: { or: ['user', 'manager', 'operator'] } })),
      true
    )
  })

  it('does not match when no value in the or list equals the context value', () => {
    const c = ctx({ role: 'root' })
    assert.equal(checkAccessPolicy(c, oneRule({ role: { or: ['user', 'manager'] } })), null)
  })

  it('accepts a single (non-array) value and wraps it automatically', () => {
    const c = ctx({ role: 'user' })
    assert.equal(checkAccessPolicy(c, oneRule({ role: { or: 'user' } })), true)
  })

  it('supports pattern objects inside the or list', () => {
    const c = ctx({ url: '/api/v1/accounts/bob' })
    assert.equal(
      checkAccessPolicy(c, oneRule({ url: { or: [{ glob: '/api/v1/accounts/*' }, '/other'] } })),
      true
    )
  })

  it('works with labels (array context value)', () => {
    const c = ctx({ labels: ['internal'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: { or: ['internal', 'beta'] } })), true)
  })
})

describe('logical operator: or_not', () => {
  it('matches when NONE of the or values equal the context value', () => {
    const c = ctx({ role: 'root' })
    assert.equal(checkAccessPolicy(c, oneRule({ role: { or_not: ['user', 'manager'] } })), true)
  })

  it('does not match when at least one or value equals the context value', () => {
    const c = ctx({ role: 'user' })
    assert.equal(checkAccessPolicy(c, oneRule({ role: { or_not: ['user', 'manager'] } })), null)
  })
})

/*
 * Logical operators: and
 */
describe('logical operator: and (for labels)', () => {
  it('matches when ALL listed labels are present', () => {
    const c = ctx({ labels: ['internal', 'beta', 'tester'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: { and: ['internal', 'beta'] } })), true)
  })

  it('does not match when any listed label is absent', () => {
    const c = ctx({ labels: ['internal'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: { and: ['internal', 'beta'] } })), null)
  })

  it('accepts a single (non-array) value and wraps it automatically', () => {
    const c = ctx({ labels: ['internal'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: { and: 'internal' } })), true)
  })
})

describe('logical operator: and_not', () => {
  it('matches when NOT all listed labels are present (at least one absent)', () => {
    const c = ctx({ labels: ['internal'] }) // 'beta' is absent
    assert.equal(checkAccessPolicy(c, oneRule({ label: { and_not: ['internal', 'beta'] } })), true)
  })

  it('does not match when all listed labels are present', () => {
    const c = ctx({ labels: ['internal', 'beta'] })
    assert.equal(checkAccessPolicy(c, oneRule({ label: { and_not: ['internal', 'beta'] } })), null)
  })
})

/*
 * Realistic end-to-end policy scenarios
 */
describe('end-to-end policy scenarios', () => {
  it('service-account allow-list: svc- prefix may POST to /api/ingest', () => {
    const policy = {
      svc_ingest: {
        when: { user: { regex: '^svc-' }, method: 'POST', url: { glob: '/api/ingest/**' } },
        then: 'allow',
      },
    }
    const svc = ctx({ user: 'svc-collector', method: 'POST', url: '/api/ingest/events' })
    const usr = ctx({ user: 'alice', method: 'POST', url: '/api/ingest/events' })

    assert.equal(checkAccessPolicy(svc, policy), true)
    assert.equal(checkAccessPolicy(usr, policy), null) // falls back to RBAC
  })

  it('read-only policy: allow GET, deny everything else', () => {
    const policy = {
      allow_get: { when: { method: 'GET' }, then: 'allow' },
      deny_rest: { when: { method: { or_not: ['GET'] } }, then: 'deny' },
    }
    assert.equal(checkAccessPolicy(ctx({ method: 'GET' }), policy), true)
    assert.equal(checkAccessPolicy(ctx({ method: 'POST' }), policy), false)
    assert.equal(checkAccessPolicy(ctx({ method: 'DELETE' }), policy), false)
  })

  it('privileged-label policy: internal+beta users may access /beta routes', () => {
    const policy = {
      beta_access: {
        when: {
          label: { and: ['internal', 'beta'] },
          url: { glob: '/api/beta/*' },
        },
        then: 'allow',
      },
    }
    const betaUser = ctx({ labels: ['internal', 'beta'], url: '/api/beta/feature' })
    const normalUser = ctx({ labels: ['internal'], url: '/api/beta/feature' })

    assert.equal(checkAccessPolicy(betaUser, policy), true)
    assert.equal(checkAccessPolicy(normalUser, policy), null)
  })

  it('provider-scoped policy: ldap users are denied access to account management', () => {
    const policy = {
      no_ldap_accounts: {
        when: { provider: 'ldap', url: { glob: '/api/accounts/*' } },
        then: 'deny',
      },
    }
    const ldap = ctx({ provider: 'ldap', url: '/api/accounts/bob' })
    const local = ctx({ provider: 'local', url: '/api/accounts/alice' })

    assert.equal(checkAccessPolicy(ldap, policy), false)
    assert.equal(checkAccessPolicy(local, policy), null)
  })
})

/*
 * matchPattern — direct unit tests
 *
 * matchPattern(contextValue, pattern, negate, isArray)
 *
 * These tests exercise the function in isolation, with simpler call sites
 * than the checkAccessPolicy wrappers above.
 */
describe('matchPattern: is / is_not', () => {
  it('is: returns true when value equals pattern.is', () => {
    assert.equal(matchPattern('root', { is: 'root' }), true)
  })

  it('is: returns false when value differs', () => {
    assert.equal(matchPattern('user', { is: 'root' }), false)
  })

  it('is_not: returns true when value differs from pattern.is_not', () => {
    assert.equal(matchPattern('user', { is_not: 'root' }), true)
  })

  it('is_not: returns false when value equals pattern.is_not', () => {
    assert.equal(matchPattern('root', { is_not: 'root' }), false)
  })
})

describe('matchPattern: glob / glob_not', () => {
  it('glob: returns true on a matching path', () => {
    assert.equal(matchPattern('/api/accounts/alice', { glob: '/api/accounts/*' }), true)
  })

  it('glob: returns false when the path does not match', () => {
    assert.equal(matchPattern('/api/settings', { glob: '/api/accounts/*' }), false)
  })

  it('glob: * does not cross path separators (minimatch default)', () => {
    assert.equal(matchPattern('/api/ingest/events', { glob: '/api/ingest*' }), false)
    assert.equal(matchPattern('/api/ingest/events', { glob: '/api/ingest/**' }), true)
  })

  it('glob_not: returns true when path does NOT match the glob', () => {
    assert.equal(matchPattern('/api/settings', { glob_not: '/api/accounts/*' }), true)
  })

  it('glob_not: returns false when path matches the glob', () => {
    assert.equal(matchPattern('/api/accounts/alice', { glob_not: '/api/accounts/*' }), false)
  })
})

describe('matchPattern: regex / regex_not', () => {
  it('regex: returns true when value matches the regex', () => {
    assert.equal(matchPattern('svc-deploy', { regex: '^svc-' }), true)
  })

  it('regex: returns false when value does not match the regex', () => {
    assert.equal(matchPattern('alice', { regex: '^svc-' }), false)
  })

  it('regex: returns false (fails closed) when the regex is invalid', () => {
    assert.equal(matchPattern('alice', { regex: '[invalid' }), false)
  })

  it('regex_not: returns true when value does NOT match the regex', () => {
    assert.equal(matchPattern('alice', { regex_not: '^svc-' }), true)
  })

  it('regex_not: returns false when value matches the regex', () => {
    assert.equal(matchPattern('svc-deploy', { regex_not: '^svc-' }), false)
  })

  it('regex_not: returns true (fails open) when the regex is invalid', () => {
    // Documented behaviour: regex_not with an invalid pattern is treated as
    // "not matching anything", so the _not result is true (fail-open).
    assert.equal(matchPattern('alice', { regex_not: '[invalid' }), true)
  })
})

describe('matchPattern: negate parameter', () => {
  it('negate=true inverts a true result to false', () => {
    assert.equal(matchPattern('root', { is: 'root' }, true), false)
  })

  it('negate=true inverts a false result to true', () => {
    assert.equal(matchPattern('user', { is: 'root' }, true), true)
  })
})

describe('matchPattern: isArray (label context)', () => {
  it('returns true when any element in the array matches pattern.is', () => {
    assert.equal(matchPattern(['internal', 'beta'], { is: 'beta' }, false, true), true)
  })

  it('returns false when no element in the array matches pattern.is', () => {
    assert.equal(matchPattern(['internal'], { is: 'beta' }, false, true), false)
  })

  it('returns false when the array is empty', () => {
    assert.equal(matchPattern([], { is: 'beta' }, false, true), false)
  })

  it('returns false when contextValue is null/undefined', () => {
    assert.equal(matchPattern(null, { is: 'beta' }, false, true), false)
    assert.equal(matchPattern(undefined, { is: 'beta' }, false, true), false)
  })

  it('glob match against an array element', () => {
    assert.equal(
      matchPattern(['/api/accounts/alice'], { glob: '/api/accounts/*' }, false, true),
      true
    )
  })
})

describe('matchPattern: unknown pattern key returns false', () => {
  it('returns false when the pattern object has no recognised key', () => {
    assert.equal(matchPattern('anything', { unknown_key: 'value' }), false)
  })
})

/*
 * matchOr — direct unit tests
 */
describe('matchOr: scalar context value', () => {
  it('returns true when at least one condition matches', () => {
    assert.equal(matchOr('manager', ['user', 'manager', 'operator']), true)
  })

  it('returns false when no condition matches', () => {
    assert.equal(matchOr('root', ['user', 'manager']), false)
  })

  it('auto-wraps a single non-array condition', () => {
    assert.equal(matchOr('user', 'user'), true)
    assert.equal(matchOr('root', 'user'), false)
  })

  it('supports pattern objects inside the list', () => {
    assert.equal(matchOr('svc-worker', [{ regex: '^svc-' }, 'admin']), true)
    assert.equal(matchOr('alice', [{ regex: '^svc-' }, 'admin']), false)
  })

  it('returns false for an empty conditions array', () => {
    assert.equal(matchOr('user', []), false)
  })
})

describe('matchOr: array context value (labels)', () => {
  it('returns true when at least one label is in the list', () => {
    assert.equal(matchOr(['internal', 'beta'], ['beta', 'preview'], true), true)
  })

  it('returns false when no label is in the list', () => {
    assert.equal(matchOr(['internal'], ['beta', 'preview'], true), false)
  })
})

/*
 * matchAnd — direct unit tests
 */
describe('matchAnd: scalar context value', () => {
  it('returns true when there is exactly one condition and it matches', () => {
    assert.equal(matchAnd('user', ['user']), true)
  })

  it('returns false when there is exactly one condition and it does not match', () => {
    assert.equal(matchAnd('root', ['user']), false)
  })

  it('auto-wraps a single non-array condition', () => {
    assert.equal(matchAnd('user', 'user'), true)
  })

  it('returns true when all conditions match (single scalar — all must equal the same value)', () => {
    // AND on a scalar with multiple values can only be true if all values equal the
    // context value — practically this is only useful for the label (array) path.
    assert.equal(matchAnd('user', ['user', 'user']), true)
  })

  it('returns false when any condition does not match', () => {
    assert.equal(matchAnd('user', ['user', 'root']), false)
  })

  it('supports pattern objects inside the list', () => {
    assert.equal(matchAnd('svc-deploy', [{ regex: '^svc-' }]), true)
    assert.equal(matchAnd('alice', [{ regex: '^svc-' }]), false)
  })
})

describe('matchAnd: array context value (labels)', () => {
  it('returns true when ALL listed labels are present', () => {
    assert.equal(matchAnd(['internal', 'beta', 'tester'], ['internal', 'beta'], true), true)
  })

  it('returns false when any listed label is absent', () => {
    assert.equal(matchAnd(['internal'], ['internal', 'beta'], true), false)
  })

  it('returns true for an empty conditions array (vacuous truth)', () => {
    assert.equal(matchAnd(['internal'], [], true), true)
  })
})
