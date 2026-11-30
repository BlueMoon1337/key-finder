import { describe, expect, it } from 'vitest'
import { formatDoneAt, formatLeft, percent, secondsLeft } from './progress'

describe('time left', () => {
  it('counts down between the engine’s estimates and starts again on a new one', () => {
    expect(secondsLeft('a', null, 0.1, 0)).toBeNull()
    expect(secondsLeft('a', 200, 0.5, 1000)).toBe(200)
    expect(secondsLeft('a', 200, 0.5, 31_000)).toBe(170)
    expect(secondsLeft('a', 200, 0.5, 500_000)).toBe(0) // never below nothing
    expect(secondsLeft('a', 150, 0.6, 40_000)).toBe(150) // a fresh estimate
    expect(secondsLeft('a', 150, 0.61, 50_000)).toBe(150) // the same number, but the song moved on
    expect(secondsLeft('a', undefined, 0.7, 60_000)).toBeNull() // an older engine sends none
  })

  it('reads naturally', () => {
    expect(formatLeft(3)).toBe('almost done')
    expect(formatLeft(12)).toBe('about 10 s left')
    expect(formatLeft(44)).toBe('about 40 s left')
    expect(formatLeft(58)).toBe('about 1 min left')
    expect(formatLeft(200)).toBe('about 3 min left')
    expect(formatLeft(3600)).toBe('about 1 h left')
    expect(formatLeft(4800)).toBe('about 1 h 20 min left')
  })

  it('shows whole percentages and never 100 % before it’s done', () => {
    expect(percent(0)).toBe('0%')
    expect(percent(0.527)).toBe('52%')
    expect(percent(0.999)).toBe('99%')
  })

  it('says the day when it won’t be done today', () => {
    const now = new Date(2026, 10, 30, 12, 0).getTime()
    expect(formatDoneAt(600, now)).not.toMatch(/Mon|Tue/)
    expect(formatDoneAt(14 * 3600, now)).toMatch(/Tue/)
  })
})
