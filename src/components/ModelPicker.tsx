import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Backend, ImportOptions, SeparationMode } from '../api'
import { type Settings, extraStems, importOptionsFrom, updateSettings, useApp } from '../store'
import { onCancel } from './Ask'
import { Switch } from './Switch'

/**
 * Asks, when songs are added, how to separate them: the engine (Best quality, Standard, Fast),
 * the stems, and choir and strings. The choice becomes the default, and "Don't ask me again" stops
 * the question (Profile ▸ New songs turns it back on).
 */

interface Pending {
  what: string
  seq: number
  resolve: (options: ImportOptions | null) => void
}

let pending: Pending | null = null
let seq = 0
const listeners = new Set<() => void>()
const setPending = (p: Pending | null) => {
  pending = p
  listeners.forEach((fn) => fn())
}

/** Opens the question for ``what`` ("“Song.mp3”", "3 songs"); null when cancelled. */
export function chooseModel(what: string): Promise<ImportOptions | null> {
  return new Promise((resolve) => {
    pending?.resolve(null)
    setPending({ what, seq: ++seq, resolve })
  })
}

/** Says what the open question is about anew, as more is added to it. */
export function renameQuestion(what: string) {
  if (pending) setPending({ ...pending, what })
}

export const isChoosingModel = () => pending !== null

export function ModelPickerHost() {
  const p = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => pending,
  )
  return p ? <ModelPicker key={p.seq} ask={p} /> : null
}

const STEMS: { value: SeparationMode; label: string; needs?: 'neural' }[] = [
  { value: '4stems', label: 'Vocals · Drums · Bass · Other' },
  { value: '2stems', label: 'Vocals · Accompaniment' },
  { value: '6stems', label: '6 stems (+ Guitar · Piano)', needs: 'neural' },
  { value: 'none', label: 'No separation (key, tempo and chords only)' },
]

function ModelPicker({ ask }: { ask: Pending }) {
  const settings = useApp((s) => s.settings)
  const caps = useApp((s) => s.capabilities)
  const hasDemucs = !!caps?.backends.includes('demucs')
  const hasBest = !!caps?.backends.includes('best')
  // Standard is Demucs when it's here ("auto"); otherwise the fast separator is all there is.
  const initialBackend: Backend =
    settings.backend === 'best' && hasBest ? 'best' : settings.backend === 'dsp' || !hasDemucs ? 'dsp' : 'demucs'
  const [backend, setBackend] = useState<Backend>(initialBackend)
  const [mode, setMode] = useState<SeparationMode>(settings.mode === '6stems' && !hasDemucs ? '4stems' : settings.mode)
  const [choir, setChoir] = useState(settings.choir)
  const [strings, setStrings] = useState(settings.strings)
  const [dontAsk, setDontAsk] = useState(false)
  const addRef = useRef<HTMLButtonElement>(null)

  const draft: Settings = { ...settings, backend, mode, choir, strings }
  const extras = extraStems(draft, caps)
  const neural = backend !== 'dsp'
  const extrasWhy = mode === 'none' ? 'needs separation' : !neural ? 'needs Best quality or Standard' : null

  const engines: { value: Backend; label: string; note: string; available: boolean }[] = [
    { value: 'best', label: 'Best quality', note: 'BS-RoFormer for the vocals, then Demucs: the cleanest vocals. Slowest.', available: hasBest },
    { value: 'demucs', label: 'Standard', note: 'Demucs: clean stems, a few minutes a song.', available: hasDemucs },
    { value: 'dsp', label: 'Fast', note: 'The built-in separator: seconds, but rough. For turning a part down.', available: true },
  ]

  const answer = (add: boolean) => {
    if (pending?.seq === ask.seq) setPending(null)
    if (!add) return ask.resolve(null)
    // Standard is "auto", as in Profile: Demucs, or the fast separator if Demucs can't be had
    // (offline the first time). The choice becomes the default, and maybe stops the question.
    const chosen: Backend = backend === 'demucs' ? 'auto' : backend
    updateSettings({ backend: chosen, mode, choir, strings, ...(dontAsk ? { askModel: false } : {}) })
    ask.resolve(importOptionsFrom({ ...draft, backend: chosen }))
  }

  useEffect(() => {
    addRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') answer(false)
      else if (e.key === 'Enter' && !e.isComposing && !(e.target instanceof HTMLSelectElement)) answer(!onCancel(e))
      else return
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  return (
    <div className="menu-backdrop center ask-backdrop" onKeyDown={(e) => e.stopPropagation()}>
      <div className="dialog ask model-picker" role="dialog" aria-modal="true" aria-label="Choose how to separate">
        <h3 className="ask-title">How should KeyFinder separate {ask.what}?</h3>

        <div className="model-engines" role="radiogroup" aria-label="Separation engine">
          {engines.map((e) => (
            <label key={e.value} className={`model-engine ${backend === e.value ? 'on' : ''} ${e.available ? '' : 'unavailable'}`}>
              <input
                type="radio"
                name="engine"
                value={e.value}
                checked={backend === e.value}
                disabled={!e.available}
                onChange={() => setBackend(e.value)}
              />
              <span>
                <b>{e.label}</b>
                <span className="muted">{e.available ? e.note : 'Not installed in this engine.'}</span>
              </span>
            </label>
          ))}
        </div>

        <label className="model-stems">
          <span className="muted">Stems</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as SeparationMode)}>
            {STEMS.map((s) => (
              <option key={s.value} value={s.value} disabled={s.needs === 'neural' && !neural}>
                {s.label}
                {s.needs === 'neural' && !neural ? ' (needs Best quality or Standard)' : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="model-extras">
          <Switch
            checked={extras.choir}
            disabled={!!extrasWhy || !caps?.choir?.installed}
            onChange={setChoir}
            label={<span>Split vocals into Lead and Choir{extrasWhy ? <span className="muted"> ({extrasWhy})</span> : ''}</span>}
          />
          <Switch
            checked={extras.strings}
            disabled={!!extrasWhy}
            onChange={setStrings}
            label={<span>Strings &amp; Pads{extrasWhy ? <span className="muted"> ({extrasWhy})</span> : ''}</span>}
          />
        </div>

        <label className="model-dont-ask">
          <input type="checkbox" checked={dontAsk} onChange={(e) => setDontAsk(e.target.checked)} />
          <span>
            Don’t ask me again
            <span className="muted"> · use this choice for new songs; Profile ▸ New songs changes it</span>
          </span>
        </label>

        <div className="dialog-actions">
          <span className="dialog-actions-spacer" />
          <button data-cancel onClick={() => answer(false)}>Cancel</button>
          <button ref={addRef} className="primary" onClick={() => answer(true)}>
            Add
          </button>
        </div>
      </div>
    </div>
  )
}
