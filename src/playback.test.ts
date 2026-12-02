import { describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({ apiUrl: (p: string) => p, stemPath: () => '' }))
const { countInBeats } = await import('./playback')

describe('countInBeats', () => {
  it('counts in one bar of the song', () => {
    expect(countInBeats(3)).toBe(3)
    expect(countInBeats(4)).toBe(4)
    expect(countInBeats(6)).toBe(6)
  })
  it('uses four when the bar is unknown or unlikely', () => {
    expect(countInBeats(undefined)).toBe(4)
    expect(countInBeats(0)).toBe(4)
    expect(countInBeats(1)).toBe(4)
    expect(countInBeats(32)).toBe(4)
  })
})
