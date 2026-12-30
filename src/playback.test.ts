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

describe('playback', () => {
  // Just enough of a browser: an <audio> that starts when the test says so, and fails if paused first.
  class Element {
    currentTime = 0
    duration = 20
    src = ''
    listeners: Record<string, () => void> = {}
    reject: ((e: Error) => void) | null = null
    resolve: (() => void) | null = null
    addEventListener(name: string, fn: () => void) {
      this.listeners[name] = fn
    }
    removeAttribute() {}
    load() {}
    play() {
      return new Promise<void>((resolve, reject) => Object.assign(this, { resolve, reject }))
    }
    pause() {
      this.reject?.(new Error('The play() request was interrupted by a call to pause().'))
    }
  }
  const elements: Element[] = []
  const node = { connect: (n: unknown) => n, disconnect() {}, gain: { setTargetAtTime() {} } }
  vi.stubGlobal('Audio', function () {
    elements.push(new Element())
    return elements[elements.length - 1]
  })
  vi.stubGlobal('AudioContext', function () {
    return { currentTime: 0, resume: async () => {}, createGain: () => node, createMediaElementSource: () => node }
  })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('window', { setInterval: () => 0, setTimeout: () => 0 })
  const song = (id: string) => ({ id, stems: ['original'], analysis: { duration: 20, beats: [], downbeats: [] } }) as never
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  const start = async (id: string) => {
    const { playback } = await import('./playback')
    playback.unload()
    playback.load(song(id))
    void playback.play()
    await settle()
    return { playback, el: elements[elements.length - 1] }
  }

  it('says nothing when another song is chosen while one is starting', async () => {
    const { playback } = await start('a')
    playback.load(song('b'))
    await settle()
    expect(playback.state).toMatchObject({ playing: false, error: null })
  })

  it('stops a song that is still starting', async () => {
    const { playback, el } = await start('a')
    playback.toggle()
    el.resolve!()
    await settle()
    expect(playback.state).toMatchObject({ playing: false, error: null })
  })

  it('still reports a song that can’t be played', async () => {
    const { playback, el } = await start('a')
    el.reject!(new Error('no supported source'))
    await settle()
    expect(playback.state.error).toContain('no supported source')
  })

  it('comes round when a loop reaches the end of the song', async () => {
    const { playback, el } = await start('a')
    el.resolve!()
    await settle()
    playback.setLoop({ a: 15, b: 20, on: true })
    el.currentTime = 20
    el.listeners.ended()
    el.resolve!()
    await settle()
    expect(el.currentTime).toBe(15)
    expect(playback.state.playing).toBe(true)
    playback.setLoop({ on: false })
    el.listeners.ended()
    expect(playback.state.playing).toBe(false)
  })

  it('doesn’t loop over nothing', async () => {
    const { playback, el } = await start('a')
    el.currentTime = 5
    playback.setLoopPoint('a')
    playback.setLoopPoint('b')
    expect(playback.state.loop).toEqual({ a: 5, b: null, on: false })
    el.currentTime = 9
    playback.setLoopPoint('b')
    expect(playback.state.loop).toEqual({ a: 5, b: 9, on: true })
  })
})
