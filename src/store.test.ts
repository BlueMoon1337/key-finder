import { beforeEach, describe, expect, it, vi } from 'vitest'

// Songs the stand-in engine sends back when the test says so, to arrive in any order.
const pending = new Map<string, (song: unknown) => void>()
vi.mock('./api', () => ({
  getSong: (id: string) => new Promise((resolve) => pending.set(id, resolve)),
}))
const loaded: string[] = []
vi.mock('./playback', () => ({
  playback: {
    state: { song: null },
    load: (song: { id: string }) => loaded.push(song.id),
    play: async () => {},
  },
}))
vi.mock('./platform', () => ({ desktop: null }))
vi.mock('./components/ModelPicker', () => ({ chooseModel: async () => null }))

const { loadSong } = await import('./store')
const ready = (id: string) => ({ id, status: 'ready', analysis: {} })

describe('loadSong', () => {
  beforeEach(() => {
    pending.clear()
    loaded.length = 0
  })

  it('keeps the last song asked for when answers arrive out of order', async () => {
    const first = loadSong('a')
    const second = loadSong('b')
    pending.get('b')!(ready('b'))
    await second
    pending.get('a')!(ready('a'))
    await first
    expect(loaded).toEqual(['b'])
  })
})
