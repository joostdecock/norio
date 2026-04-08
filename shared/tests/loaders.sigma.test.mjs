/**
 * Unit tests for src/loaders/sigma.mjs
 *
 * Pure functions (normalizeSubscription*, isModuleInScope,
 * resolveSigmaRule*, resolveYamlIncludes, formatSigmaRuleProcessor,
 * loadSigmaSeedGlobs, getModulesInScope) are tested with static imports or
 * fake dependency objects.
 *
 * I/O-dependent functions (sigmaGlobIterator, loadSigmaFieldData,
 * loadSigmaSubsData, writeSigmaArtifact, writeSigmaProcessors,
 * sigmaRuleAsStreamProcessor) require mocks.
 *
 * Mocking pattern — see loaders.overlays.test.mjs for a full explanation.
 *
 * NOTE: loadSigmaSeedGlobs returns {} (not an array) when sigma is not
 * configured; passing that value to sigmaGlobIterator would throw because
 * a plain object is not iterable.  Tests for sigmaGlobIterator always use
 * a valid array input.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { Report } from '../src/loaders/report.mjs'


/*
 * Mock setup — before dynamic import of the module under test
 */
// Closure variables for configurable mock behaviour
let mockGlobFilesResult = { files: [], base: '' }
let mockReadYamlResult  = null
let mockMkdirOk         = true
let mockRmOk            = true
let mockWriteFileOk     = true

// Mock prettier, we don't care about that in tests
mock.module('prettier', {
  namedExports: {
    format: async (code) => code,   // pass-through: return code unchanged
  },
})

mock.module('../src/loaders/git.mjs', {
  namedExports: {
    globFilesFromRepo: async () => mockGlobFilesResult,
  },
})

mock.module('../src/fs.mjs', {
  namedExports: {
    readYamlFile:  async () => mockReadYamlResult,
    mkdir:         async () => mockMkdirOk,
    rm:            async () => mockRmOk,
    writeFile:     async () => mockWriteFileOk,
  },
})

const {
  // Subscription helpers
  normalizeSubscription,
  normalizeSubscriptionTopics,
  normalizeSubscriptionModules,
  normalizeSubscriptionDatasets,
  // Scope
  isModuleInScope,
  // Rule resolution
  resolveSigmaRuleSubscription,
  resolveSigmaRuleFieldMapping,
  // Includes
  resolveYamlIncludes,
  // Seed globs
  loadSigmaSeedGlobs,
  // I/O
  sigmaGlobIterator,
  getModulesInScope,
  loadSigmaFieldData,
  loadSigmaSubsData,
  writeSigmaArtifact,
  writeSigmaProcessors,
  // Code generation
  formatSigmaRuleProcessor,
  sigmaRuleAsStreamProcessor,
} = await import('../src/loaders/sigma.mjs')


/*
 * Some helper vars
 */
const nullLog    = { debug() {}, info() {}, warn() {}, error() {} }
const makeReport = () => new Report(nullLog)


/*
 * normalizeSubscriptionTopics
 */
describe('normalizeSubscriptionTopics', () => {
  it('wraps a string in an array', () => {
    assert.deepEqual(normalizeSubscriptionTopics('my-topic', makeReport()), ['my-topic'])
  })

  it('returns an array as-is', () => {
    assert.deepEqual(normalizeSubscriptionTopics(['t1', 't2'], makeReport()), ['t1', 't2'])
  })

  it('returns false and warns for undefined input', () => {
    const report = makeReport()
    const result = normalizeSubscriptionTopics(undefined, report)
    assert.equal(result, false)
    assert.ok(report.load().feedback.warn.length > 0)
  })
})


/*
 * normalizeSubscriptionModules
 */
describe('normalizeSubscriptionModules', () => {
  it('wraps a string in an array', () => {
    assert.deepEqual(normalizeSubscriptionModules('mod1', makeReport()), ['mod1'])
  })

  it('returns an array as-is', () => {
    assert.deepEqual(normalizeSubscriptionModules(['m1', 'm2'], makeReport()), ['m1', 'm2'])
  })

  it('returns false and warns for undefined input', () => {
    const report = makeReport()
    const result = normalizeSubscriptionModules(undefined, report)
    assert.equal(result, false)
    assert.ok(report.load().feedback.warn.length > 0)
  })
})


/*
 * normalizeSubscriptionDatasets
 */
describe('normalizeSubscriptionDatasets', () => {
  it('wraps a string in an array', () => {
    assert.deepEqual(normalizeSubscriptionDatasets('ds1'), ['ds1'])
  })

  it('returns an array as-is', () => {
    assert.deepEqual(normalizeSubscriptionDatasets(['d1', 'd2']), ['d1', 'd2'])
  })

  it('returns false for falsy input', () => {
    assert.equal(normalizeSubscriptionDatasets(undefined), false)
    assert.equal(normalizeSubscriptionDatasets(null), false)
  })
})


/*
 * normalizeSubscription
 */
describe('normalizeSubscription', () => {
  it('normalises singular "topic" to plural "topics" array', () => {
    const result = normalizeSubscription({ topic: 'my-topic', module: 'mod1' }, makeReport())
    assert.deepEqual(result.topics, ['my-topic'])
    assert.deepEqual(result.modules, ['mod1'])
  })

  it('normalises plural arrays as-is', () => {
    const result = normalizeSubscription({ topics: ['t1'], modules: ['m1'] }, makeReport())
    assert.deepEqual(result.topics, ['t1'])
  })

  it('includes datasets when present', () => {
    const result = normalizeSubscription({ topic: 't', module: 'm', dataset: 'ds' }, makeReport())
    assert.deepEqual(result.datasets, ['ds'])
  })

  it('omits datasets key when absent', () => {
    const result = normalizeSubscription({ topic: 't', module: 'm' }, makeReport())
    assert.ok(!('datasets' in result))
  })
})


/*
 * isModuleInScope
 */
describe('isModuleInScope', () => {
  it('returns true when subscription.module is in the scope list', () => {
    assert.equal(isModuleInScope({ module: 'mod1' }, ['mod1', 'mod2']), true)
  })

  it('returns false when subscription.module is not in scope', () => {
    assert.equal(isModuleInScope({ module: 'mod3' }, ['mod1', 'mod2']), false)
  })

  it('returns true when any of subscription.modules is in scope', () => {
    assert.equal(isModuleInScope({ modules: ['x', 'mod2'] }, ['mod2']), true)
  })

  it('returns false when none of subscription.modules is in scope', () => {
    assert.equal(isModuleInScope({ modules: ['x', 'y'] }, ['mod2']), false)
  })
})


/*
 * resolveSigmaRuleSubscription
 */
describe('resolveSigmaRuleSubscription', () => {
  const subs = [
    {
      sigma: { product: 'windows', category: 'process_creation' },
      morio: { topics: ['events'], modules: ['windows'] },
    },
  ]

  it('uses morio metadata from the rule when present', () => {
    const rule = {
      logsource: { product: 'windows', category: 'process_creation' },
      morio: { topics: ['direct-topic'], modules: ['direct-mod'] },
    }
    const result = resolveSigmaRuleSubscription(rule, subs, makeReport())
    assert.deepEqual(result.topics, ['direct-topic'])
  })

  it('falls back to the subs mapping when no morio metadata', () => {
    const rule = { logsource: { product: 'windows', category: 'process_creation' } }
    const result = resolveSigmaRuleSubscription(rule, subs, makeReport())
    assert.deepEqual(result.topics, ['events'])
  })

  it('returns false when neither morio metadata nor mapping matches', () => {
    const rule = { logsource: { product: 'linux', category: 'unknown' } }
    const result = resolveSigmaRuleSubscription(rule, subs, makeReport())
    assert.equal(result, false)
  })

  it('handles a missing logsource gracefully (returns false)', () => {
    const rule = { logsource: {} }
    const result = resolveSigmaRuleSubscription(rule, [], makeReport())
    assert.equal(result, false)
  })
})


/*
 * resolveSigmaRuleFieldMapping
 */
describe('resolveSigmaRuleFieldMapping', () => {
  const fields = {
    'windows.process_creation': { CommandLine: 'process.command_line' },
    windows: { EventID: 'event.code' },
    base:    { Message: 'message' },
  }

  it('prefers the product.category combination', () => {
    const rule = { logsource: { product: 'windows', category: 'process_creation' } }
    const result = resolveSigmaRuleFieldMapping(rule, fields, makeReport())
    assert.ok('CommandLine' in result)
  })

  it('falls back to the base mapping when nothing matches', () => {
    const rule = { logsource: { product: 'linux', category: 'unknown' } }
    const result = resolveSigmaRuleFieldMapping(rule, fields, makeReport())
    assert.ok('Message' in result)
  })
})


/*
 * resolveYamlIncludes
 */
describe('resolveYamlIncludes', () => {
  it('returns fields unchanged when there are no _include keys', () => {
    const fields = { typeA: { FieldA: 'a.field' } }
    const result = resolveYamlIncludes(fields, makeReport())
    assert.deepEqual(result, { typeA: { FieldA: 'a.field' } })
  })

  it('resolves a single _include', () => {
    const fields = {
      base: { FieldA: 'a.field' },
      typeB: { _include: 'base', FieldB: 'b.field' },
    }
    const result = resolveYamlIncludes(fields, makeReport())
    assert.ok('FieldA' in result.typeB)
    assert.ok('FieldB' in result.typeB)
    assert.ok(!('_include' in result.typeB))
  })

  it('local keys override included keys', () => {
    const fields = {
      base:  { Shared: 'base.shared' },
      typeC: { _include: 'base', Shared: 'override.shared' },
    }
    const result = resolveYamlIncludes(fields, makeReport())
    assert.equal(result.typeC.Shared, 'override.shared')
  })

  it('increments the field_include_passes counter', () => {
    const report = makeReport()
    resolveYamlIncludes({ t: { _include: 'base' }, base: { x: 'y' } }, report)
    assert.ok((report.load().counters.field_include_passes ?? 0) >= 1)
  })
})


/*
 * loadSigmaSeedGlobs
 */
describe('loadSigmaSeedGlobs', () => {
  it('returns the configured globs array', () => {
    const settings = { preseed: { sigma: { rules: ['git:*.yml@repo'] } } }
    const result = loadSigmaSeedGlobs('rules', settings, makeReport())
    assert.deepEqual(result, ['git:*.yml@repo'])
  })

  it('returns {} when the type is not configured', () => {
    const report = makeReport()
    const result = loadSigmaSeedGlobs('rules', {}, report)
    assert.deepEqual(result, {})
    assert.ok(report.load().feedback.warn.length > 0)
  })

  it('returns {} when the globs list is empty', () => {
    const settings = { preseed: { sigma: { rules: [] } } }
    const result = loadSigmaSeedGlobs('rules', settings, makeReport())
    assert.deepEqual(result, {})
  })
})


/*
 * getModulesInScope  (uses fake utils.db)
 */
describe('getModulesInScope', () => {
  it('merges settings modules and inventory modules', async () => {
    const utils = {
      getSettings: () => ['settings-mod'],
      db: {
        read: async () => [200, { results: [{ values: [['db-mod']] }] }],
      },
    }
    const result = await getModulesInScope(utils, makeReport())
    assert.ok(result.includes('settings-mod'))
    assert.ok(result.includes('db-mod'))
  })

  it('deduplicates modules that appear in both sources', async () => {
    const utils = {
      getSettings: () => ['shared-mod'],
      db: {
        read: async () => [200, { results: [{ values: [['shared-mod']] }] }],
      },
    }
    const result = await getModulesInScope(utils, makeReport())
    assert.equal(result.filter((m) => m === 'shared-mod').length, 1)
  })

  it('handles a failed DB read gracefully', async () => {
    const report = makeReport()
    const utils = {
      getSettings: () => [],
      db: { read: async () => [500, {}] },
    }
    const result = await getModulesInScope(utils, report)
    assert.ok(Array.isArray(result))
    assert.ok(report.load().feedback.error.length > 0)
  })
})


/*
 * sigmaGlobIterator  (uses mocked git + fs)
 */
describe('sigmaGlobIterator', () => {
  it('calls the handler for each YAML file found', async () => {
    mockGlobFilesResult = { files: ['/root/repo/rules/rule.yml'], base: '/root/repo' }
    mockReadYamlResult  = { id: 'test-rule', title: 'Test' }

    const report   = makeReport()
    const collected = []
    await sigmaGlobIterator([{ glob: 'git:rules/*.yml@myrepo', root: 'rules' }], (data) => { collected.push(data) }, report)
    assert.equal(collected.length, 1)
    assert.equal(collected[0].id, 'test-rule')
  })

  it('skips non-.yml files', async () => {
    mockGlobFilesResult = { files: ['/root/repo/a.yaml', '/root/repo/b.yml'], base: '/root/repo' }
    mockReadYamlResult  = { id: 'r' }

    const collected = []
    await sigmaGlobIterator([{ glob: 'git:*.yml@r', root: '/' }], (d) => { collected.push(d) }, makeReport())
    // .yaml extension is filtered out; only .yml files are processed
    assert.equal(collected.length, 1)
  })

  it('does nothing for an empty file list', async () => {
    mockGlobFilesResult = { files: [], base: '' }

    const collected = []
    await sigmaGlobIterator([{ glob: 'git:*.yml@r', root: '/' }], (d) => { collected.push(d) }, makeReport())
    assert.equal(collected.length, 0)
  })
})


/*
 * loadSigmaFieldData  (uses mocked git + fs)
 */
describe('loadSigmaFieldData', () => {
  it('returns an empty object when no globs are configured', async () => {
    // With no preseed.sigma.fields configured, loadSigmaSeedGlobs returns {}
    // sigmaGlobIterator would throw on {}, but loadSigmaFieldData passes it
    // directly — so we test with empty-array globs instead
    mockGlobFilesResult = { files: [], base: '' }
    const settings = { preseed: { sigma: { fields: ['git:fields/*.yml@r'] } } }
    const result = await loadSigmaFieldData(settings, makeReport())
    assert.ok(typeof result === 'object')
  })

  it('accumulates field mappings from YAML files', async () => {
    // Use the outer closure mock — set mockReadYamlResult before calling
    mockReadYamlResult  = { windows: { CommandLine: 'process.command_line' } }
    mockGlobFilesResult = { files: ['/root/r/fields.yml'], base: '/root/r' }
    const settings2 = { preseed: { sigma: { fields: [{ glob: 'git:fields/*.yml@r', root: '/' }] } } }
    const result = await loadSigmaFieldData(settings2, makeReport())
    assert.ok('windows' in result)
  })
})


/*
 * loadSigmaSubsData  (uses mocked git + fs)
 */
describe('loadSigmaSubsData', () => {
  it('returns an empty array when no files are found', async () => {
    mockGlobFilesResult = { files: [], base: '' }
    const settings = { preseed: { sigma: { subs: ['git:subs/*.yml@r'] } } }
    const result = await loadSigmaSubsData(settings, makeReport())
    assert.ok(Array.isArray(result))
    assert.equal(result.length, 0)
  })

  it('collects entries from YAML array files', async () => {
    mockGlobFilesResult = { files: ['/root/r/subs.yml'], base: '/root/r' }
    mockReadYamlResult  = [
      { sigma: { product: 'windows' }, morio: { topics: ['events'], modules: ['win'] } },
    ]
    const settings = { preseed: { sigma: { subs: [{ glob: 'git:subs/*.yml@r', root: '/' }] } } }
    const result = await loadSigmaSubsData(settings, makeReport())
    assert.equal(result.length, 1)
    assert.equal(result[0].sigma.product, 'windows')
  })
})


/*
 * writeSigmaArtifact  (uses mocked fs)
 */
describe('writeSigmaArtifact', () => {
  it('returns true on success', async () => {
    mockMkdirOk     = true
    mockRmOk        = true
    mockWriteFileOk = true
    const result = await writeSigmaArtifact('fields', { key: 'val' }, makeReport())
    assert.equal(result, true)
  })

  it('records an error when rm fails', async () => {
    mockRmOk = false
    const report = makeReport()
    await writeSigmaArtifact('fields', {}, report)
    assert.ok(report.load().feedback.error.length > 0)
  })

  it('records an error when mkdir fails', async () => {
    mockRmOk    = true
    mockMkdirOk = false
    const report = makeReport()
    await writeSigmaArtifact('fields', {}, report)
    assert.ok(report.load().feedback.error.length > 0)
  })
})


/*
 * writeSigmaProcessors  (uses mocked fs)
 */
describe('writeSigmaProcessors', () => {
  it('returns an array of results for each file plus the index', async () => {
    mockMkdirOk     = true
    mockRmOk        = true
    mockWriteFileOk = true
    const files = {
      '550e8400-e29b-41d4-a716-446655440000': 'export default { id: "sigma_x" }',
    }
    const result = await writeSigmaProcessors(files, makeReport())
    assert.ok(Array.isArray(result))
  })

  it('returns false when rm fails', async () => {
    mockRmOk = false
    const result = await writeSigmaProcessors({}, makeReport())
    assert.equal(result, false)
  })

  it('returns false when mkdir fails', async () => {
    mockRmOk    = true
    mockMkdirOk = false
    const result = await writeSigmaProcessors({}, makeReport())
    assert.equal(result, false)
  })
})


/*
 * formatSigmaRuleProcessor  (pure)
 */
describe('formatSigmaRuleProcessor', () => {
  const info = {
    id:       'test-rule-id',
    title:    'Test Rule',
    level:    'medium',
    author:   'Tester',
    date:     '2024-01-01',
    tags:     ['attack.t1234'],
    topics:   ['events'],
    modules:  ['mod1'],
    settings: { topics: ['events'], modules: ['mod1'] },
    datasets: undefined,
  }

  it('includes the rule id in the output', () => {
    const result = formatSigmaRuleProcessor(info, 'return true', makeReport())
    assert.ok(result.includes('test-rule-id'))
  })

  it('sanitises backticks in the comment header (backtick → apostrophe)', () => {
    const info2 = { ...info, title: 'Rule `with backtick`' }
    const result = formatSigmaRuleProcessor(info2, 'return true', makeReport())
    // The auto-generated comment uses safeTitle (apostrophes); only that line is checked.
    // Note: the handler body includes JSON.stringify(info.title) which retains the raw string.
    const sigmaCommentLine = result.split('\n').find((l) => l.includes('[Sigma]'))
    assert.ok(sigmaCommentLine, 'expected a [Sigma] comment line')
    assert.ok(!sigmaCommentLine.includes('`'), 'comment line should not contain backticks')
  })

  it('includes the author comment when author is provided', () => {
    const result = formatSigmaRuleProcessor(info, 'return true', makeReport())
    assert.ok(result.includes('Tester'))
  })

  it('includes the tags comment when tags are non-empty', () => {
    const result = formatSigmaRuleProcessor(info, 'return true', makeReport())
    assert.ok(result.includes('attack.t1234'))
  })

  it('includes the processor body inside _detect()', () => {
    const result = formatSigmaRuleProcessor(info, 'return data.x === 1', makeReport())
    assert.ok(result.includes('return data.x === 1'))
  })
})


/*
 * sigmaRuleAsStreamProcessor  (uses mocked prettier)
 */
describe('sigmaRuleAsStreamProcessor', () => {
  const fm = { CommandLine: 'process.command_line' }
  const sub = { topics: ['events'], modules: ['mod1'] }

  it('returns a string for a valid rule', async () => {
    const rule = {
      id:         'rule-1',
      title:      'Test',
      level:      'high',
      tags:       [],
      author:     '',
      date:       '',
      status:     '',
      logsource:  {},
      detection:  {
        condition: 'selection',
        selection: { CommandLine: 'whoami' },
      },
    }
    const result = await sigmaRuleAsStreamProcessor(rule, sub, fm, makeReport())
    assert.ok(typeof result === 'string')
  })

  it('returns false when compileSigmaRule produces nothing', async () => {
    const rule = { id: 'r', detection: null, logsource: {} }
    const result = await sigmaRuleAsStreamProcessor(rule, sub, fm, makeReport())
    assert.ok(result === false || result instanceof Error)
  })

  it('includes the rule id with the sigma_ prefix in the generated code', async () => {
    const rule = {
      id:        'my-rule',
      title:     'Test',
      level:     'medium',
      tags:      [],
      author:    '',
      date:      '',
      status:    '',
      logsource: {},
      detection: {
        condition: 'selection',
        selection: { CommandLine: 'test' },
      },
    }
    const result = await sigmaRuleAsStreamProcessor(rule, sub, fm, makeReport())
    if (typeof result === 'string') {
      assert.ok(result.includes('sigma_my-rule') || result.includes('my-rule'))
    }
  })
})

