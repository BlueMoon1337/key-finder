// App-wide state: the library, settings, which page is showing, and toasts.

import { useSyncExternalStore } from 'react'
import {
  type Backend,
  type Capabilities,
  type ChordLevel,
  type ImportOptions,
  type LyricsMode,
  type SeparationMode,
  type SongSummary,
  deleteSong,
  editSong,
  getCapabilities,
  getSong,
  importPaths,
  importUrl,
  listSongs,
  uploadFile,
} from './api'
import { type EngineInfo, desktop } from './platform'
import { chooseModel, renameQuestion } from './components/ModelPicker'
import { playback } from './playback'
import { pcOf } from './keys'
import { isPackage } from './media'

export type View = 'library' | 'profile' | 'player' | 'chords' | 'keys' | 'circle' | 'transpose'
export type SortKey = 'added' | 'title' | 'artist' | 'bpm' | 'key'
export type Filter = 'all' | 'ready' | 'processing' | 'major' | 'minor'

export interface Settings {
  mode: SeparationMode
  backend: Backend
  chordLevel: ChordLevel
  sort: SortKey
  sortDesc: boolean
  sidebar: boolean
  /** How the song's chord chart draws chords. */
  chordView: 'piano' | 'guitar'
  /** Lyrics for new songs: LRCLIB, else transcribed ('auto'); LRCLIB only; or none. */
  lyrics: LyricsMode
  /** New songs: split the vocals into lead and choir; take out strings & pads (both need Demucs). */
  choir: boolean
  strings: boolean
  /** Ask how to separate each time songs are added (ModelPicker), rather than using the above. */
  askModel: boolean
}

export interface Toast {
  id: number
  message: string
  error: boolean
}

export interface AppState {
  songs: SongSummary[] | null
  libraryError: string | null
  capabilities: Capabilities | null
  engine: EngineInfo | null
  view: View
  /** The song open in the player (also the one in the mini player). */
  songId: string | null
  settings: Settings
  toast: Toast | null
  /** Bumped to ask the library's search field for focus (⌘F). */
  focusSearch: number
  addOpen: boolean
  /** The chord the Chord Library shows. */
  /** ``name`` spells the root when it came from somewhere that spells it its own way (B♯ in C♯ major). */
  chord: { root: number; type: string; name?: string }
}

const SETTINGS_KEY = 'keyfinder.settings'
const DEFAULT_SETTINGS: Settings = {
  mode: '4stems',
  backend: 'auto',
  chordLevel: 'intermediate',
  sort: 'added',
  sortDesc: true,
  sidebar: true,
  lyrics: 'auto',
  chordView: 'piano',
  choir: false,
  strings: false,
  askModel: true,
}

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return DEFAULT_SETTINGS
  }
}

let state: AppState = {
  songs: null,
  libraryError: null,
  capabilities: null,
  engine: null,
  view: 'library',
  songId: null,
  settings: loadSettings(),
  toast: null,
  focusSearch: 0,
  addOpen: false,
  chord: { root: 0, type: 'maj' },
}
const listeners = new Set<() => void>()

export function getState() {
  return state
}

export function setState(patch: Partial<AppState>) {
  state = { ...state, ...patch }
  listeners.forEach((fn) => fn())
}

export function useApp<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => select(state),
  )
}

export function updateSettings(patch: Partial<Settings>) {
  const settings = { ...state.settings, ...patch }
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {
    /* private mode */
  }
  setState({ settings })
}

// ------------------------------------------------------------------ toasts

let toastSeq = 0
let toastTimer = 0
export function toast(message: string, error = false) {
  clearTimeout(toastTimer)
  setState({ toast: { id: ++toastSeq, message, error } })
  toastTimer = window.setTimeout(() => setState({ toast: null }), error ? 7000 : 3500)
}

export const errorMessage = (e: unknown) => String((e as Error)?.message ?? e)

// ------------------------------------------------------------------ routing

export function navigate(view: View, songId?: string) {
  const hash =
    view === 'player' && songId
      ? `#/song/${songId}`
      : view === 'profile' || view === 'chords' || view === 'keys' || view === 'circle' || view === 'transpose'
        ? `#/${view}`
        : '#/'
  if (location.hash !== hash) location.hash = hash
  else applyRoute()
}

/**
 * Opens the Chord Library at a chord: its root's pitch class and its type ("min7"), and how to
 * spell the root ("B♯", "F♭") if not the library's usual way.
 */
export function openChord(root: number, type: string, name?: string) {
  location.hash = `#/chords/${root}/${type}${name ? `/${encodeURIComponent(name)}` : ''}`
}

/** A root's name from a link, kept only if it's a note name that sounds as the root. */
function rootSpelling(name: string | undefined, root: number) {
  if (!name) return undefined
  try {
    const n = decodeURIComponent(name)
    return /^[A-G][♯♭]?$/.test(n) && pcOf(n) === root ? n : undefined
  } catch {
    return undefined
  }
}

export function applyRoute() {
  const m = location.hash.match(/^#\/song\/([0-9a-f]{32})$/)
  const chord = location.hash.match(/^#\/chords(?:\/(\d{1,2})\/([\w-]+)(?:\/([^/]+))?)?$/)
  if (m) setState({ view: 'player', songId: m[1] })
  else if (chord) setState({ view: 'chords', chord: chord[1] ? { root: Number(chord[1]) % 12, type: chord[2], name: rootSpelling(chord[3], Number(chord[1]) % 12) } : state.chord })
  else {
    const page = location.hash.slice(2)
    setState({ view: page === 'profile' || page === 'keys' || page === 'circle' || page === 'transpose' ? page : 'library' })
  }
}

// ------------------------------------------------------------------ library

let pollTimer = 0

export async function refreshLibrary() {
  clearTimeout(pollTimer)
  try {
    const songs = await listSongs()
    // Most checks find nothing new: then the library isn't drawn again.
    if (state.libraryError || JSON.stringify(songs) !== JSON.stringify(state.songs)) setState({ songs, libraryError: null })
    // Follow processing songs closely; otherwise check now and then (another window, the CLI).
    const busy = songs.some((s) => s.status === 'queued' || s.status === 'processing')
    pollTimer = window.setTimeout(refreshLibrary, busy ? 1200 : 15000)
  } catch (e) {
    setState({ libraryError: errorMessage(e) })
    pollTimer = window.setTimeout(refreshLibrary, 3000)
  }
}

export async function loadCapabilities() {
  try {
    setState({ capabilities: await getCapabilities() })
  } catch {
    window.setTimeout(loadCapabilities, 2000)
  }
}

function importOptions(): ImportOptions {
  return importOptionsFrom(state.settings)
}

/** What to ask the engine for, from settings (the defaults, or a choice in the model dialog). */
export function importOptionsFrom(settings: Settings): ImportOptions {
  const { mode, backend, lyrics } = settings
  const hasDemucs = state.capabilities?.backends.includes('demucs')
  // The fast DSP separator does 2 or 4 stems; ask for 4 when 6 isn't possible.
  if (mode === '6stems' && !hasDemucs) return { mode: '4stems', backend: 'auto', lyrics }
  if ((backend === 'demucs' || backend === 'best') && !hasDemucs) return { mode, backend: 'auto', lyrics }
  if (backend === 'best' && !state.capabilities?.backends.includes('best')) {
    return { mode, backend: 'auto', lyrics, ...extraStems({ ...settings, backend: 'auto' }) }
  }
  return { mode, backend, lyrics, ...extraStems(settings) }
}

/** Choir and strings, when they can be done: separating with Demucs or Best quality (and, for the
 * choir, with its model runner in the engine). */
export function extraStems(s: Settings = state.settings, caps = state.capabilities) {
  const demucs = !!caps?.backends.includes('demucs') && s.backend !== 'dsp' && s.mode !== 'none'
  return { choir: s.choir && demucs && !!caps?.choir?.installed, strings: s.strings && demucs }
}

function added(count: number, failed: string[]) {
  if (failed.length) toast(failed.join(' · '), true)
  else if (count) toast(count === 1 ? 'Song added. Finding its key, tempo and chords…' : `${count} songs added.`)
  void refreshLibrary()
}

const describe = (names: string[]) => (names.length === 1 ? `“${names[0].split(/[\\/]/).pop()}”` : `these ${names.length} songs`)

// One question at a time: what's added while one is open waits for its answer, rather than
// cancelling it (and losing the songs it was about).
let lastQuestion: Promise<unknown> = Promise.resolve()

/** Asks how to separate (the model dialog), unless the user said not to, perhaps just now. */
function askOptions(what: () => string, shown?: () => void): Promise<ImportOptions | null> {
  const answer = lastQuestion.then(() => {
    if (!state.settings.askModel) return importOptions()
    shown?.()
    return chooseModel(what())
  })
  lastQuestion = answer.catch(() => {})
  return answer
}

/** How to separate what's being added. Stems (a zip or a folder) aren't separated, so there's
 * nothing to ask about them. */
async function optionsFor(names: string[], shown?: () => void): Promise<ImportOptions | null> {
  if (!state.settings.askModel || names.every(isPackage)) return importOptions()
  return askOptions(() => describe(names), shown)
}

/** The engine takes this many files in one request: a big import goes in parts, showing as it goes. */
const PATHS_AT_ONCE = 20

/** Songs the question about them hasn't been answered for: those opened meanwhile join them. */
let asking: { paths: string[]; shown: boolean } | null = null

/** Desktop: files picked in a native dialog, dropped on the window, or opened with the app. */
export async function addPaths(paths: string[]) {
  if (!paths.length) return
  // A Mac hands over songs opened together one by one: they're one import, with one question.
  if (asking && !paths.every(isPackage)) {
    asking.paths.push(...paths)
    if (asking.shown) renameQuestion(describe(asking.paths))
    return
  }
  let all = paths
  let options: ImportOptions | null
  if (state.settings.askModel && !paths.every(isPackage)) {
    const mine = { paths: [...paths], shown: false }
    asking = mine
    try {
      options = await optionsFor(mine.paths, () => (mine.shown = true))
    } finally {
      asking = null
    }
    all = mine.paths
  } else options = importOptions()
  if (!options) return
  let count = 0
  const problems: string[] = []
  for (let i = 0; i < all.length; i += PATHS_AT_ONCE) {
    const part = all.slice(i, i + PATHS_AT_ONCE)
    try {
      const { created, failed } = await importPaths(part, options)
      count += created.length
      problems.push(...failed.map((f) => `${f.path.split(/[\\/]/).pop()}: ${f.error}`))
    } catch (e) {
      problems.push(part.length === all.length ? errorMessage(e) : `${part.length} files: ${errorMessage(e)}`)
    }
    if (i + PATHS_AT_ONCE < all.length) void refreshLibrary()
  }
  added(count, problems)
}

/** Dropped or chosen File objects: by path on the desktop, uploaded in a browser. */
export async function addFiles(files: File[]) {
  if (!files.length) return
  if (desktop) {
    const paths = files.map((f) => desktop!.pathForFile(f)).filter(Boolean)
    if (paths.length) return addPaths(paths)
  }
  const options = await optionsFor(files.map((f) => f.name))
  if (!options) return
  let count = 0
  const failed: string[] = []
  for (const file of files) {
    try {
      await uploadFile(file, options)
      count++
    } catch (e) {
      failed.push(`${file.name}: ${errorMessage(e)}`)
    }
    void refreshLibrary()
  }
  added(count, failed)
}

/** Adds a song from a link; false when the model dialog was cancelled. */
export async function addUrl(url: string): Promise<boolean> {
  const options = await askOptions(() => 'the song from that link')
  if (!options) return false
  await importUrl(url, options)
  added(1, [])
  return true
}

export async function removeSong(id: string) {
  await deleteSong(id)
  if (state.songId === id) setState({ songId: null })
  await refreshLibrary()
}

export async function renameSong(id: string, patch: { title?: string; artist?: string }) {
  await editSong(id, patch)
  await refreshLibrary()
}

// ------------------------------------------------------------------ playback

// Which loadSong call is the latest: songs asked for in quick succession (previous, then next)
// can arrive out of order, and only the last one asked for may end up in the player.
let latestLoad = 0

/** Loads a song into the player (if it isn't already) and optionally starts it. */
export async function loadSong(id: string, { autoplay = false } = {}) {
  const ticket = ++latestLoad
  if (playback.state.song?.id !== id) {
    const song = await getSong(id)
    if (ticket !== latestLoad) return // another song was asked for meanwhile
    if (song.status !== 'ready' || !song.analysis) throw new Error('This song is still being processed.')
    playback.load(song)
  }
  if (autoplay) await playback.play()
}

/** The ready songs in library order (newest first), for the mini player's previous / next. */
export function neighbour(id: string, step: 1 | -1): string | null {
  const ready = (state.songs ?? []).filter((s) => s.status === 'ready').sort((a, b) => b.created_at - a.created_at)
  const i = ready.findIndex((s) => s.id === id)
  if (i < 0 || !ready.length) return ready[0]?.id ?? null
  return ready[(i + step + ready.length) % ready.length].id
}
