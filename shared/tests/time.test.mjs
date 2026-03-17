/**
 * Unit tests for src/time.mjs
 *
 * secondsSince  – delegates to Date.now(); tested by passing known timestamps
 * timeSince     – branches on the seconds delta; each branch is exercised
 *                 with a timestamp constructed from Date.now()
 *
 * No mocking is required: both functions are pure modulo Date.now(), which
 * is stable enough within a single test run.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { secondsSince, timeSince } from '../src/time.mjs'


/*
 * Helpers — build timestamps by subtracting a fixed number of seconds from
 * Date.now() immediately before each assertion so clock drift is negligible.
 */
const ago = (seconds) => Date.now() - seconds * 1000


/*
 * secondsSince
 */
describe('secondsSince', () => {
  it('returns approximately the number of seconds since the timestamp', () => {
    const result = secondsSince(ago(10))
    assert.ok(result >= 9.9, `expected ≥ 9.9, got ${result}`)
    assert.ok(result < 11,   `expected < 11, got ${result}`)
  })

  it('returns a positive number for a past timestamp', () => {
    assert.ok(secondsSince(ago(1)) > 0)
  })

  it('returns a negative number for a future timestamp', () => {
    assert.ok(secondsSince(Date.now() + 5000) < 0)
  })

  it('returns a floating-point value (millisecond precision)', () => {
    const result = secondsSince(Date.now() - 500)
    assert.ok(result > 0 && result < 1)
  })
})


/*
 * timeSince — branch coverage
 *
 * Branches (in order):
 *   1.  seconds_since < 120         → "X.X seconds"
 *   2.  seconds_since < 600         → "X minutes and Y seconds"
 *   3.  seconds_since < 7 200       → "X minutes"
 *   4.  seconds_since < 21 600      → "X hours and Y minutes"
 *   5.  seconds_since < 270 000     → "X hours"
 *   6.  else                        → "X days"
 */
describe('timeSince: return shape', () => {
  it('returns an object with time_since and seconds_since', () => {
    const result = timeSince(ago(30))
    assert.ok('time_since'    in result)
    assert.ok('seconds_since' in result)
  })

  it('seconds_since is a number close to the elapsed time', () => {
    const result = timeSince(ago(30))
    assert.ok(result.seconds_since >= 29.9)
    assert.ok(result.seconds_since < 31)
  })
})

describe('timeSince: branch 1 — seconds (< 120 s)', () => {
  it('reports in seconds for a 30-second-old timestamp', () => {
    const { time_since } = timeSince(ago(30))
    assert.match(time_since, /seconds$/)
  })

  it('time_since includes a decimal value', () => {
    // The format is "X.X seconds" — the number is rounded to 1 decimal place
    const { time_since } = timeSince(ago(50))
    assert.match(time_since, /^\d+\.?\d* seconds$/)
  })
})

describe('timeSince: branch 2 — minutes and seconds (120 s – 600 s)', () => {
  it('reports "X minutes and Y seconds" for a 4-minute-old timestamp', () => {
    const { time_since } = timeSince(ago(250))   // 4m 10s
    assert.match(time_since, /^\d+ minutes and \d+ seconds$/)
  })

  it('minutes value is correct', () => {
    const { time_since } = timeSince(ago(250))
    assert.ok(time_since.startsWith('4 minutes'))
  })

  it('seconds value is correct', () => {
    // 250 s → 4 min 10 s; allow ±1 for execution time
    const { time_since } = timeSince(ago(250))
    const secs = Number(time_since.match(/and (\d+) seconds/)[1])
    assert.ok(secs >= 9 && secs <= 11)
  })
})

describe('timeSince: branch 3 — minutes only (600 s – 7 200 s)', () => {
  it('reports in whole minutes for a 30-minute-old timestamp', () => {
    const { time_since } = timeSince(ago(1800))
    assert.match(time_since, /^\d+ minutes$/)
  })

  it('minute value is approximately correct', () => {
    const { time_since } = timeSince(ago(1800))   // 30 minutes
    const mins = Number(time_since.match(/^(\d+)/)[1])
    assert.ok(mins === 30)
  })
})

describe('timeSince: branch 4 — hours and minutes (7 200 s – 21 600 s)', () => {
  it('reports "X hours and Y minutes" for a 2.5-hour-old timestamp', () => {
    const { time_since } = timeSince(ago(9000))   // 2h 30m
    assert.match(time_since, /^\d+ hours and \d+ minutes$/)
  })

  it('hours value is correct', () => {
    const { time_since } = timeSince(ago(9000))
    assert.ok(time_since.startsWith('2 hours'))
  })

  it('minutes value is correct', () => {
    // 9000 s = 2 h 30 m exactly; allow ±1 for execution time
    const { time_since } = timeSince(ago(9000))
    const mins = Number(time_since.match(/and (\d+) minutes/)[1])
    assert.ok(mins >= 29 && mins <= 31)
  })
})

describe('timeSince: branch 5 — hours only (21 600 s – 270 000 s)', () => {
  it('reports in whole hours for a 36-hour-old timestamp', () => {
    const { time_since } = timeSince(ago(36 * 3600))
    assert.match(time_since, /^\d+ hours$/)
  })

  it('hours value is approximately correct', () => {
    const { time_since } = timeSince(ago(36 * 3600))
    const hrs = Number(time_since.match(/^(\d+)/)[1])
    assert.ok(hrs === 36)
  })
})

describe('timeSince: branch 6 — days (> 270 000 s)', () => {
  it('reports in days for a 4-day-old timestamp', () => {
    const { time_since } = timeSince(ago(4 * 24 * 3600))
    assert.match(time_since, /^\d+ days$/)
  })

  it('day value is correct', () => {
    const { time_since } = timeSince(ago(4 * 24 * 3600))
    assert.ok(time_since.startsWith('4 days'))
  })
})

