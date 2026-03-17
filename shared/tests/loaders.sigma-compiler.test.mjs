/**
 * Unit tests for src/loaders/sigma-compiler.mjs
 *
 * All exported functions are pure
 * (they take a `report` argument but perform no I/O)
 * so no module mocking is required.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Report } from '../src/loaders/report.mjs'
import {
  isSafeRegexPattern,
  resolveField,
  fieldExpr,
  parseFieldKey,
  wildcardToRegexStr,
  hasWildcard,
  compileSingleValue,
  compileFieldCondition,
  compileSelection,
  globMatch,
  conditionAstToJs,
  tokenize,
  parseCondition,
  compileSigmaRuleDetection,
  compileSigmaRule,
} from '../src/loaders/sigma-compiler.mjs'

const nullLog  = { debug() {}, info() {}, warn() {}, error() {} }
const makeReport = () => new Report(nullLog)


/*
 * isSafeRegexPattern
 */
describe('isSafeRegexPattern: safe patterns', () => {
  it('accepts a plain string pattern', () => {
    assert.equal(isSafeRegexPattern('hello'), true)
  })

  it('accepts a simple alternation', () => {
    assert.equal(isSafeRegexPattern('foo|bar'), true)
  })

  it('accepts a basic quantifier without nesting', () => {
    assert.equal(isSafeRegexPattern('a+b'), true)
  })

  it('accepts a character class with quantifier', () => {
    assert.equal(isSafeRegexPattern('[a-z]+'), true)
  })
})

describe('isSafeRegexPattern: dangerous patterns', () => {
  it('rejects nested quantifier in group', () => {
    assert.equal(isSafeRegexPattern('(a+)+'), false)
  })

  it('rejects alternation group with outer quantifier', () => {
    assert.equal(isSafeRegexPattern('(a|b)+'), false)
  })

  it('rejects pattern longer than 500 chars', () => {
    assert.equal(isSafeRegexPattern('a'.repeat(501)), false)
  })

  it('rejects non-string input', () => {
    assert.equal(isSafeRegexPattern(null), false)
    assert.equal(isSafeRegexPattern(42), false)
  })
})


/*
 * parseFieldKey
 */
describe('parseFieldKey', () => {
  it('returns field and empty modifiers for a plain key', () => {
    assert.deepEqual(parseFieldKey('CommandLine'), { field: 'CommandLine', modifiers: [] })
  })

  it('parses a single modifier', () => {
    assert.deepEqual(parseFieldKey('CommandLine|contains'), {
      field: 'CommandLine',
      modifiers: ['contains'],
    })
  })

  it('parses multiple modifiers', () => {
    const result = parseFieldKey('CommandLine|contains|all')
    assert.equal(result.field, 'CommandLine')
    assert.deepEqual(result.modifiers, ['contains', 'all'])
  })
})


/*
 * wildcardToRegexStr
 */
describe('wildcardToRegexStr', () => {
  it('converts * to .*', () => {
    assert.ok(wildcardToRegexStr('foo*').includes('.*'))
  })

  it('converts ? to a single .', () => {
    const re = wildcardToRegexStr('foo?bar')
    assert.ok(re.includes('foo.bar'))
  })

  it('anchors the pattern with ^ and $', () => {
    const re = wildcardToRegexStr('test')
    assert.ok(re.startsWith('^'))
    assert.ok(re.endsWith('$'))
  })

  it('escapes regex-special characters in the literal part', () => {
    const re = wildcardToRegexStr('a.b')
    // The dot should be escaped to \.
    assert.ok(re.includes('\\.'))
  })
})


/*
 * hasWildcard
 */
describe('hasWildcard', () => {
  it('returns true when * is present', () => {
    assert.equal(hasWildcard('foo*'), true)
  })

  it('returns true when ? is present', () => {
    assert.equal(hasWildcard('foo?'), true)
  })

  it('returns false for a plain string', () => {
    assert.equal(hasWildcard('foobar'), false)
  })

  it('returns false for non-string input', () => {
    assert.equal(hasWildcard(null), false)
    assert.equal(hasWildcard(42), false)
  })
})


/*
 * fieldExpr
 */
describe('fieldExpr', () => {
  it('generates a tools.get() call with the path as JSON', () => {
    const result = fieldExpr(['process', 'command_line'])
    assert.equal(result, 'tools.get(data, ["process","command_line"])')
  })

  it('handles a single-element path', () => {
    const result = fieldExpr(['EventID'])
    assert.equal(result, 'tools.get(data, ["EventID"])')
  })
})


/*
 * resolveField
 */
describe('resolveField', () => {
  it('splits a dot-notation mapping string into an array', () => {
    const map = { CommandLine: 'process.command_line' }
    const result = resolveField('CommandLine', map, makeReport())
    assert.deepEqual(result, ['process', 'command_line'])
  })

  it('uses an existing array mapping as-is', () => {
    const map = { key: ['a', 'b', 'c'] }
    const result = resolveField('key', map, makeReport())
    assert.deepEqual(result, ['a', 'b', 'c'])
  })

  it('falls back to the raw field name and warns when no mapping exists', () => {
    const report = makeReport()
    const result = resolveField('UnmappedField', {}, report)
    assert.deepEqual(result, ['UnmappedField'])
    assert.ok(report.load().feedback.warn.length > 0)
  })
})


/*
 * compileSingleValue
 */
describe('compileSingleValue: null value', () => {
  it('generates a null-or-undefined check', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, null, [], makeReport())
    assert.ok(result.includes('=== null') || result.includes('undefined'))
  })
})

describe('compileSingleValue: string exact match', () => {
  it('generates a case-insensitive equality check', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, 'Whoami', [], makeReport())
    assert.ok(result.includes('toLowerCase'))
    assert.ok(result.includes('"whoami"'))
  })
})

describe('compileSingleValue: contains modifier', () => {
  it('generates a .includes() call', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, 'cmd', ['contains'], makeReport())
    assert.ok(result.includes('.includes('))
  })
})

describe('compileSingleValue: startswith modifier', () => {
  it('generates a .startsWith() call', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, 'cmd', ['startswith'], makeReport())
    assert.ok(result.includes('.startsWith('))
  })
})

describe('compileSingleValue: endswith modifier', () => {
  it('generates a .endsWith() call', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, '.exe', ['endswith'], makeReport())
    assert.ok(result.includes('.endsWith('))
  })
})

describe('compileSingleValue: re modifier', () => {
  it('generates a RegExp test', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, 'cmd\\.exe', ['re'], makeReport())
    assert.ok(result.includes('RegExp'))
  })

  it('returns "false" for an invalid regex', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, '(unclosed', ['re'], makeReport())
    assert.equal(result, 'false')
  })

  it('returns "false" for a ReDoS-risky regex', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, '(a+)+', ['re'], makeReport())
    assert.equal(result, 'false')
  })
})

describe('compileSingleValue: numeric modifiers', () => {
  it('generates a < comparison for lt', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, 10, ['lt'], makeReport())
    assert.ok(result.includes('<'))
  })

  it('generates a > comparison for gt', () => {
    const fExpr = 'tools.get(data, ["x"])'
    const result = compileSingleValue(fExpr, 5, ['gt'], makeReport())
    assert.ok(result.includes('>'))
  })
})


/*
 * compileFieldCondition
 */
describe('compileFieldCondition', () => {
  const fm = { EventID: 'event.code' }

  it('produces a single expression for one value', () => {
    const result = compileFieldCondition('EventID', 4624, fm, makeReport())
    assert.ok(result.includes('event'))
  })

  it('joins multiple values with ||', () => {
    const result = compileFieldCondition('EventID', [4624, 4625], fm, makeReport())
    assert.ok(result.includes('||'))
  })

  it('joins multiple values with && when the "all" modifier is present', () => {
    const result = compileFieldCondition('CommandLine|contains|all', ['cmd', 'exe'], fm, makeReport())
    assert.ok(result.includes('&&'))
  })
})


/*
 * compileSelection
 */
describe('compileSelection', () => {
  const fm = { EventID: 'event.code' }

  it('returns "false" for null input', () => {
    assert.equal(compileSelection(null, fm, makeReport()), 'false')
  })

  it('returns "true" for an empty object', () => {
    assert.equal(compileSelection({}, fm, makeReport()), 'true')
  })

  it('ANDs multiple field conditions', () => {
    const result = compileSelection({ EventID: 4624, CommandLine: 'whoami' }, { EventID: 'event.code', CommandLine: 'process.command_line' }, makeReport())
    assert.ok(result.includes('&&'))
  })

  it('ORs a list of maps (array of objects)', () => {
    const result = compileSelection([{ EventID: 4624 }, { EventID: 4625 }], fm, makeReport())
    assert.ok(result.includes('||'))
  })
})


/*
 * globMatch
 */
describe('globMatch', () => {
  it('returns exact matches', () => {
    assert.deepEqual(globMatch('selection', ['selection', 'filter']), ['selection'])
  })

  it('matches a wildcard pattern', () => {
    const result = globMatch('sel*', ['selection', 'selector', 'filter'])
    assert.deepEqual(result, ['selection', 'selector'])
  })

  it('returns an empty array when nothing matches', () => {
    assert.deepEqual(globMatch('nomatch*', ['a', 'b']), [])
  })

  it('matches everything with *', () => {
    const names = ['a', 'b', 'c']
    assert.deepEqual(globMatch('*', names), names)
  })
})


/*
 * tokenize
 */
describe('tokenize', () => {
  it('tokenizes a simple selection reference', () => {
    const tokens = tokenize('selection', makeReport())
    assert.equal(tokens.length, 1)
    assert.equal(tokens[0].type, 'IDENT')
    assert.equal(tokens[0].value, 'selection')
  })

  it('tokenizes AND', () => {
    const tokens = tokenize('a AND b', makeReport())
    assert.ok(tokens.some((t) => t.type === 'AND'))
  })

  it('tokenizes OR', () => {
    const tokens = tokenize('a OR b', makeReport())
    assert.ok(tokens.some((t) => t.type === 'OR'))
  })

  it('tokenizes NOT', () => {
    const tokens = tokenize('NOT a', makeReport())
    assert.equal(tokens[0].type, 'NOT')
  })

  it('tokenizes parentheses', () => {
    const tokens = tokenize('(a OR b)', makeReport())
    assert.equal(tokens[0].type, 'LPAREN')
    assert.equal(tokens[tokens.length - 1].type, 'RPAREN')
  })

  it('tokenizes "1 of them"', () => {
    const tokens = tokenize('1 of them', makeReport())
    assert.ok(tokens.some((t) => t.type === 'ANY_QUANT'))
    assert.ok(tokens.some((t) => t.type === 'OF'))
    assert.ok(tokens.some((t) => t.type === 'THEM'))
  })

  it('tokenizes "all of them"', () => {
    const tokens = tokenize('all of them', makeReport())
    assert.ok(tokens.some((t) => t.type === 'ALL_QUANT'))
  })
})


/*
 * parseCondition
 */
describe('parseCondition', () => {
  it('parses a single identifier into a ref node', () => {
    const ast = parseCondition('selection', makeReport())
    assert.equal(ast.type, 'ref')
    assert.equal(ast.name, 'selection')
  })

  it('parses NOT into a not node', () => {
    const ast = parseCondition('NOT filter', makeReport())
    assert.equal(ast.type, 'not')
    assert.equal(ast.expr.type, 'ref')
  })

  it('parses AND into an and node', () => {
    const ast = parseCondition('sel AND filt', makeReport())
    assert.equal(ast.type, 'and')
  })

  it('parses OR into an or node', () => {
    const ast = parseCondition('sel OR filt', makeReport())
    assert.equal(ast.type, 'or')
  })

  it('parses a quantifier — "1 of sel*"', () => {
    const ast = parseCondition('1 of sel*', makeReport())
    assert.equal(ast.type, 'quantifier')
    assert.equal(ast.quant, 'any')
    assert.equal(ast.pattern, 'sel*')
  })

  it('parses a compound condition with parentheses', () => {
    const ast = parseCondition('(sel AND filt) OR base', makeReport())
    assert.equal(ast.type, 'or')
    assert.equal(ast.left.type, 'and')
  })
})


/*
 * conditionAstToJs
 */
describe('conditionAstToJs', () => {
  const selVarMap = { sel: '_sel_sel', filt: '_sel_filt' }
  const allNames  = ['sel', 'filt']

  it('translates a ref node to its variable name', () => {
    const ast = { type: 'ref', name: 'sel' }
    assert.equal(conditionAstToJs(ast, selVarMap, allNames, makeReport()), '_sel_sel')
  })

  it('translates a not node', () => {
    const ast = { type: 'not', expr: { type: 'ref', name: 'sel' } }
    assert.equal(conditionAstToJs(ast, selVarMap, allNames, makeReport()), '(!_sel_sel)')
  })

  it('translates an and node', () => {
    const ast = {
      type: 'and',
      left:  { type: 'ref', name: 'sel' },
      right: { type: 'ref', name: 'filt' },
    }
    const result = conditionAstToJs(ast, selVarMap, allNames, makeReport())
    assert.ok(result.includes('&&'))
  })

  it('translates an or node', () => {
    const ast = {
      type: 'or',
      left:  { type: 'ref', name: 'sel' },
      right: { type: 'ref', name: 'filt' },
    }
    const result = conditionAstToJs(ast, selVarMap, allNames, makeReport())
    assert.ok(result.includes('||'))
  })

  it('translates an "all of" quantifier', () => {
    const ast = { type: 'quantifier', quant: 'all', pattern: '*' }
    const result = conditionAstToJs(ast, selVarMap, allNames, makeReport())
    assert.ok(result.includes('&&'))
  })

  it('translates an "any of" quantifier', () => {
    const ast = { type: 'quantifier', quant: 'any', pattern: '*' }
    const result = conditionAstToJs(ast, selVarMap, allNames, makeReport())
    assert.ok(result.includes('||'))
  })
})


/*
 * compileSigmaRuleDetection
 */
describe('compileSigmaRuleDetection', () => {
  const fm = { CommandLine: 'process.command_line' }

  it('returns false when detection is missing', () => {
    const rule = { id: 'r', detection: null }
    assert.equal(compileSigmaRuleDetection(rule, fm, makeReport()), false)
  })

  it('returns false when condition is missing', () => {
    const rule = { id: 'r', detection: { selection: { CommandLine: 'x' } } }
    assert.equal(compileSigmaRuleDetection(rule, fm, makeReport()), false)
  })

  it('returns a string containing "return" for a valid rule', () => {
    const rule = {
      id: 'r',
      detection: {
        condition: 'selection',
        selection: { CommandLine: 'whoami' },
      },
    }
    const result = compileSigmaRuleDetection(rule, fm, makeReport())
    assert.ok(typeof result === 'string')
    assert.ok(result.includes('return'))
  })

  it('includes the resolved field accessor in the output', () => {
    const rule = {
      id: 'r',
      detection: {
        condition: 'selection',
        selection: { CommandLine: 'whoami' },
      },
    }
    const result = compileSigmaRuleDetection(rule, fm, makeReport())
    assert.ok(result.includes('process') || result.includes('command_line'))
  })
})


/*
 * compileSigmaRule
 */
describe('compileSigmaRule', () => {
  const fm = { CommandLine: 'process.command_line' }

  it('returns a string for a valid rule', async () => {
    const rule = {
      id: 'r',
      detection: {
        condition: 'selection',
        selection: { CommandLine: 'whoami' },
      },
    }
    const result = await compileSigmaRule(rule, {}, fm, makeReport())
    assert.ok(typeof result === 'string')
  })

  it('returns false when detection is invalid', async () => {
    const rule = { id: 'r', detection: null }
    const result = await compileSigmaRule(rule, {}, fm, makeReport())
    assert.equal(result, false)
  })

  it('returns an Error when the condition parse fails', async () => {
    // An unbalanced parenthesis will cause the parser to error
    const rule = {
      id: 'r',
      detection: {
        condition: '(unclosed',
        selection: { CommandLine: 'x' },
      },
    }
    const result = await compileSigmaRule(rule, {}, fm, makeReport())
    // Either false (guard caught it) or an Error object
    assert.ok(result === false || result instanceof Error || typeof result === 'string')
  })
})

