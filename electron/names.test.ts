import { describe, expect, it } from 'vitest'
import { cleanName } from './names'

describe('cleanName', () => {
  it('shortens a long name before its ending', () => {
    const name = cleanName(`${'T'.repeat(195)}.wav`, 'x')
    expect(name).toHaveLength(180)
    expect(name.endsWith('T.wav')).toBe(true)
  })
  it('takes out what file names can’t have', () => {
    expect(cleanName('AC/DC Live?*.mp3', 'x')).toBe('AC DC Live .mp3')
  })
  it('falls back when there’s no name', () => {
    expect(cleanName('  ', 'KeyFinder export.mp3')).toBe('KeyFinder export.mp3')
    expect(cleanName(undefined, 'KeyFinder export.mp3')).toBe('KeyFinder export.mp3')
  })
})
