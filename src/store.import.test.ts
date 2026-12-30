import { beforeEach, describe, expect, it, vi } from 'vitest'

const requests: string[][] = []
vi.mock('./api', () => ({
  importPaths: async (paths: string[]) => {
    requests.push(paths)
    return { created: paths.map((id) => ({ id })), failed: [] }
  },
  importUrl: async (url: string) => void requests.push([url]),
  listSongs: async () => [],
}))
vi.mock('./playback', () => ({ playback: { state: { song: null } } }))
vi.mock('./platform', () => ({ desktop: null }))
/** The questions asked, and the answer the test gives the one open. */
const questions: string[] = []
let answer: (options: unknown) => void = () => {}
vi.mock('./components/ModelPicker', () => ({
  chooseModel: (what: string) => {
    questions.push(what)
    return new Promise((resolve) => (answer = resolve))
  },
  renameQuestion: (what: string) => void (questions[questions.length - 1] = what),
}))
vi.stubGlobal('window', { setTimeout: () => 0 })

const { addPaths, addUrl, getState } = await import('./store')
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('adding songs', () => {
  beforeEach(() => {
    requests.length = 0
    questions.length = 0
    getState().settings.askModel = true
  })

  it('asks once about songs opened one after another, and adds them all', async () => {
    const all = [addPaths(['/one.mp3']), addPaths(['/two.mp3'])]
    await settle()
    all.push(addPaths(['/three.mp3']))
    await settle()
    expect(questions).toEqual(['these 3 songs'])
    answer({})
    await Promise.all(all)
    expect(requests).toEqual([['/one.mp3', '/two.mp3', '/three.mp3']])
  })

  it('asks about a link after the question that is open, not instead of it', async () => {
    const song = addPaths(['/one.mp3'])
    await settle()
    const link = addUrl('https://example.com/two.mp3')
    await settle()
    expect(questions).toEqual(['“one.mp3”'])
    answer({})
    await song
    await settle()
    expect(questions).toEqual(['“one.mp3”', 'the song from that link'])
    answer({})
    await link
    expect(requests).toEqual([['/one.mp3'], ['https://example.com/two.mp3']])
  })

  it('adds nothing when cancelled, and asks again the next time', async () => {
    const first = addPaths(['/one.mp3'])
    await settle()
    answer(null)
    await first
    expect(requests).toEqual([])
    const second = addPaths(['/two.mp3'])
    await settle()
    expect(questions).toEqual(['“one.mp3”', '“two.mp3”'])
    answer({})
    await second
    expect(requests).toEqual([['/two.mp3']])
  })

  it('adds every file of a big import, in parts', async () => {
    getState().settings.askModel = false
    const paths = Array.from({ length: 150 }, (_, i) => `/${i}.mp3`)
    await addPaths(paths)
    expect(requests.length).toBeGreaterThan(1)
    expect(requests.flat()).toEqual(paths)
  })
})
