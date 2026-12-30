import { type ReactNode, useEffect, useRef, useState } from 'react'
import { type BeatMap, type Chord, type ChordLevel, type ExportOptions, type Song, coverUrl, editSong, exportPath, getSong, playerPackageName, saveFromApi } from '../api'
import { STEM_KINDS, beatInBar, stemName, beatIndexAt, camelot, chordIndexAt, chordLabel, formatTime, keyName, keySectionAt, keyUsesFlats, orderStems, relativeKey } from '../music'
import { MAX_SPEED, MIN_LOOP, MIN_SPEED, playback } from '../playback'
import { errorMessage, loadSong, navigate, refreshLibrary, toast, updateSettings, useApp } from '../store'
import { LyricsPanel } from './Lyrics'
import { SongChords } from './SongChords'
import { Back5Icon, ChevronLeftIcon, Forward5Icon, LibraryIcon, PauseIcon, PlayIcon } from './Icons'
import { useFrame } from './useFrame'
import { usePlayback } from './usePlayback'
import { Switch } from './Switch'

const LEVELS: { key: ChordLevel; label: string }[] = [
  { key: 'basic', label: 'Basic' },
  { key: 'intermediate', label: 'Intermediate' },
  { key: 'advanced', label: 'Advanced' },
]

export function PlayerView({ songId }: { songId: string }) {
  const song = usePlayback((p) => p.song)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setError(null)
    loadSong(songId).catch((e) => setError(errorMessage(e)))
  }, [songId])

  if (error) {
    return (
      <main className="page player">
        <BackButton />
        <p className="empty">{error}</p>
      </main>
    )
  }
  if (!song || song.id !== songId || !song.analysis) {
    return (
      <main className="page player">
        <BackButton />
        <p className="empty">Loading…</p>
      </main>
    )
  }
  return <Player song={song} />
}

function BackButton() {
  return (
    <button className="icon-btn round back" aria-label="Back to library" onClick={() => navigate('library')}>
      <ChevronLeftIcon />
    </button>
  )
}

function Player({ song }: { song: Song }) {
  const a = song.analysis!
  const semitones = usePlayback((p) => p.semitones)
  const speed = usePlayback((p) => p.speed)
  const level = useApp((s) => s.settings.chordLevel)
  const cover = coverUrl(song)
  // The key at the playhead: medleys and key changes have several (key_sections).
  const sections = a.key_sections && a.key_sections.length > 1 ? a.key_sections : null
  const [sectionIndex, setSectionIndex] = useState(0)
  // Likewise the tempo: a song that changes tempo has several (tempo_sections).
  const tempos = a.tempo_sections && a.tempo_sections.length > 1 ? a.tempo_sections : null
  const [tempoIndex, setTempoIndex] = useState(0)
  useFrame(() => {
    const t = playback.time()
    if (sections) {
      const i = sections.indexOf(keySectionAt(sections, t)!)
      if (i !== sectionIndex) setSectionIndex(i)
    }
    if (tempos) {
      const i = tempos.indexOf(keySectionAt(tempos, t)!)
      if (i !== tempoIndex) setTempoIndex(i)
    }
  })
  const bpm = tempos ? (tempos[tempoIndex] ?? tempos[0]).bpm : a.bpm
  const nextTempo = tempos?.[tempoIndex + 1]
  const tempoSub = [
    tempos
      ? `tempo ${tempoIndex + 1} of ${tempos.length}${nextTempo ? `, then ${Math.round(nextTempo.bpm * speed)} at ${formatTime(nextTempo.start)}` : ''}`
      : speed === 1
        ? 'BPM'
        : `BPM (original ${a.bpm})`,
    a.sources?.beats === 'click' ? 'beats from the Click Track' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const current = sections ? sections[sectionIndex] ?? sections[0] : a.key
  const tonic = current.tonic + semitones
  // Each chord is spelled for the key it's in (Bb in D minor, F# in E minor).
  const flatsAt = (t: number) => {
    const k = keySectionAt(sections ?? undefined, t) ?? a.key
    return keyUsesFlats(k.tonic + semitones, k.mode)
  }
  const keySub = sections
    ? `key ${sectionIndex + 1} of ${sections.length}${sections[sectionIndex + 1] ? `, then ${keyName(sections[sectionIndex + 1].tonic + semitones, sections[sectionIndex + 1].mode)} at ${formatTime(sections[sectionIndex + 1].start)}` : ''}`
    : semitones
      ? `original ${a.key.name}`
      : a.sources?.key === 'name'
        ? 'as the stems name it'
        : `${Math.round(a.key.confidence * 100)}% confidence`
  const chords = a.chords[level] ?? []

  return (
    <main className="page player">
      <div className="player-head">
        <BackButton />
        <span className="art large">{cover ? <img src={cover} alt="" /> : <LibraryIcon />}</span>
        <div className="player-titles">
          <h1>{song.title}</h1>
          <span className="muted">{song.artist || 'Unknown artist'}</span>
        </div>
      </div>

      <section className="stats">
        <Stat label="Key" value={keyName(tonic, current.mode)} sub={keySub} />
        <Stat label="Camelot" value={camelot(tonic, current.mode)} sub={`relative ${relativeKey(tonic, current.mode)}`} />
        <Stat
          label="Tempo"
          value={(bpm * speed).toFixed(speed === 1 ? 1 : 0)}
          sub={`${tempoSub}${changesNote(a.beat_map, !!tempos)}`}
          title={changesList(a.beat_map, speed)}
        >
          <TempoFix song={song} />
        </Stat>
        <Stat label="Tuning" value={`${a.tuning_cents > 0 ? '+' : ''}${Math.round(a.tuning_cents)}`} sub="cents from A440" />
      </section>

      <NowPlaying song={song} chords={chords} semitones={semitones} flatsAt={flatsAt} />

      <SongChords chords={chords} semitones={semitones} flatsAt={flatsAt} />

      <LyricsPanel song={song} chords={chords} semitones={semitones} flatsAt={flatsAt} />

      <div className="columns">
        <Mixer song={song} />
        <Practice song={song} />
      </div>
      <p className="shortcuts">
        <kbd>Space</kbd> play/pause · <kbd>←</kbd>/<kbd>→</kbd> 5 seconds · <kbd>[</kbd>/<kbd>]</kbd> pitch · <kbd>L</kbd> loop ·{' '}
        <kbd>M</kbd> metronome · drag across the waveform to loop
      </p>
    </main>
  )
}

/**
 * " · 2 tempo changes · bars of 4 and 3": what changes through the song, if anything. With tempo
 * sections the card already says where the tempo changes, so only the bars are added.
 */
function changesNote(m: BeatMap | undefined, hasSections: boolean): string {
  if (!m) return ''
  const tempos = hasSections ? 0 : m.tempos.length - 1
  const bars = [...new Set(m.meters.map((x) => x.beats))]
  return `${tempos > 0 ? ` · ${tempos} tempo change${tempos === 1 ? '' : 's'}` : ''}${bars.length > 1 ? ` · bars of ${bars.join(', ')}` : ''}`
}

/** Each change and where it starts (at the speed you hear), for the tempo's tooltip. */
function changesList(m: BeatMap | undefined, speed: number): string | undefined {
  if (!m || (m.tempos.length < 2 && m.meters.length < 2)) return undefined
  const at = (t: number) => formatTime(t / speed)
  return [
    ...m.tempos.map((t) => `${at(t.start)}  ${(t.bpm * speed).toFixed(1)} BPM`),
    ...m.meters.map((x) => `${at(x.start)}  ${x.beats}/4`),
  ].join('\n')
}

function Stat({ label, value, sub, title, children }: { label: string; value: string; sub: string; title?: string; children?: ReactNode }) {
  return (
    <div className="stat" title={title}>
      <span className="label">{label}</span>
      <span className="value">{value}</span>
      <span className="sub">{sub}</span>
      {children}
    </div>
  )
}

/** Half / double time: tempo is often ambiguous by a factor of two, so the listener can correct it. */
function TempoFix({ song }: { song: Song }) {
  const [busy, setBusy] = useState(false)
  const scale = async (tempo: 'double' | 'half') => {
    setBusy(true)
    try {
      await editSong(song.id, { tempo })
      playback.refreshSong(await getSong(song.id))
      void refreshLibrary()
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <span className="tempo-fix">
      <button disabled={busy} title="The tempo is double what you hear: halve it" onClick={() => void scale('half')}>
        ½×
      </button>
      <button disabled={busy} title="The tempo is half what you hear: double it" onClick={() => void scale('double')}>
        2×
      </button>
    </span>
  )
}

// ---------------------------------------------------------------- now playing

const PX_PER_SECOND = 80

/** The whole waveform drawn once in each color (played, still to play), to copy from every frame. */
interface Waveform {
  peaks: number[]
  width: number
  height: number
  dpr: number
  colors: string[]
  pictures: HTMLCanvasElement[]
}

function drawWaveform(peaks: number[], { width, height }: HTMLCanvasElement, w: number, h: number, dpr: number, colors: string[]): Waveform {
  const barW = w / peaks.length
  const pictures = colors.map((color) => {
    const picture = document.createElement('canvas')
    picture.width = width
    picture.height = height
    const g = picture.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = color
    peaks.forEach((peak, i) => {
      const ph = Math.max(1, peak * (h - 10))
      g.fillRect(i * barW, (h - ph) / 2, Math.max(1, barW - 0.6), ph)
    })
    return picture
  })
  return { peaks, width, height, dpr, colors, pictures }
}

function NowPlaying({ song, chords, semitones, flatsAt }: { song: Song; chords: Chord[]; semitones: number; flatsAt: (t: number) => boolean }) {
  const a = song.analysis!
  const playing = usePlayback((p) => p.playing || p.countingIn)
  const loading = usePlayback((p) => p.loading)
  const loop = usePlayback((p) => p.loop)
  const nowRef = useRef<HTMLSpanElement>(null)
  const nextRef = useRef<HTMLSpanElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const tickerRef = useRef<HTMLDivElement>(null)
  const dotsRef = useRef<HTMLDivElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const last = useRef({ chord: -2, frame: [] as unknown[] })
  const waveform = useRef<Waveform | null>(null)
  const drag = useRef<{ start: number; moved: boolean } | null>(null)
  const duration = a.duration

  // Re-render the chord labels when the key or detail level changes.
  useEffect(() => {
    last.current.chord = -2
  }, [chords, semitones])

  useFrame(() => {
    const t = playback.time()
    const canvas = canvasRef.current
    // Paused, with nothing changed since the last frame: there's nothing to draw.
    const frame = [t, a, playback.state.playing, playback.state.loop, tickerRef.current?.clientWidth, canvas?.clientWidth, canvas?.clientHeight, window.devicePixelRatio]
    if (last.current.chord !== -2 && frame.every((v, k) => v === last.current.frame[k])) return
    last.current.frame = frame
    const time = formatTime(t)
    if (timeRef.current && timeRef.current.textContent !== time) timeRef.current.textContent = time
    if (trackRef.current && tickerRef.current) {
      trackRef.current.style.transform = `translateX(${tickerRef.current.clientWidth * 0.3 - t * PX_PER_SECOND}px)`
    }
    const i = chordIndexAt(chords, t)
    if (i !== last.current.chord) {
      last.current.chord = i
      trackRef.current?.querySelector('.chord.current')?.classList.remove('current')
      trackRef.current?.querySelector(`[data-index="${i}"]`)?.classList.add('current')
      if (nowRef.current) nowRef.current.textContent = i >= 0 ? chordLabel(chords[i], semitones, flatsAt(chords[i].start)) : '–'
      const next = chords.slice(i + 1).find((c) => c.root !== null)
      if (nextRef.current) nextRef.current.textContent = next ? chordLabel(next, semitones, flatsAt(next.start)) : '–'
    }
    const b = beatIndexAt(a.beats, t)
    const pos = beatInBar(a.beats, a.downbeats, t, a.beats_per_bar || 4)
    const fresh = b >= 0 && t - a.beats[b] < 0.15 && playback.state.playing
    dotsRef.current?.querySelectorAll('i').forEach((dot, n) => dot.classList.toggle('on', fresh && n === pos))
    draw(t)
  })

  const draw = (t: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const g = canvas.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)
    const css = getComputedStyle(canvas)
    const loopState = playback.state.loop
    if (loopState.a !== null) {
      const x0 = (loopState.a / duration) * w
      const x1 = loopState.b !== null ? (loopState.b / duration) * w : x0 + 2
      g.fillStyle = loopState.on ? css.getPropertyValue('--loop-on') : css.getPropertyValue('--loop-off')
      g.fillRect(x0, 0, Math.max(2, x1 - x0), h)
    }
    const peaks = a.waveform
    const played = (t / duration) * w
    const colors = [css.getPropertyValue('--wave-played'), css.getPropertyValue('--wave')]
    const drawn = waveform.current
    if (!drawn || drawn.peaks !== peaks || drawn.width !== canvas.width || drawn.height !== canvas.height || drawn.dpr !== dpr || drawn.colors.some((c, k) => c !== colors[k])) {
      waveform.current = drawWaveform(peaks, canvas, w, h, dpr, colors)
    }
    // The played bars from one picture, the rest from the other, parted between two bars.
    const split = peaks.length ? Math.round((Math.ceil((played * peaks.length) / w) / peaks.length) * canvas.width) : 0
    const [before, after] = waveform.current!.pictures
    g.setTransform(1, 0, 0, 1, 0, 0)
    if (split > 0) g.drawImage(before, 0, 0, split, canvas.height, 0, 0, split, canvas.height)
    if (split < canvas.width) g.drawImage(after, split, 0, canvas.width - split, canvas.height, split, 0, canvas.width - split, canvas.height)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = css.getPropertyValue('--playhead')
    g.fillRect(played - 1, 0, 2, h)
  }

  const timeAt = (clientX: number) => {
    const r = canvasRef.current!.getBoundingClientRect()
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration
  }

  return (
    <section className="panel now-playing">
      <div className="chord-now">
        <div>
          <span className="label">Now</span>
          <span className="chord-big" ref={nowRef}>
            –
          </span>
        </div>
        <div>
          <span className="label">Next</span>
          <span className="chord-next" ref={nextRef}>
            –
          </span>
        </div>
        <div className="beat-dots" ref={dotsRef} aria-hidden>
          {Array.from({ length: a.beats_per_bar || 4 }, (_, n) => (
            <i key={n} className={n === 0 ? 'down' : undefined} />
          ))}
        </div>
      </div>

      <div className="ticker" ref={tickerRef}>
        <div className="ticker-track" ref={trackRef} style={{ width: duration * PX_PER_SECOND }}>
          {chords.map((c, i) => (
            <button
              key={i}
              data-index={i}
              className={`chord ${c.root === null ? 'nc' : ''}`}
              style={{ left: c.start * PX_PER_SECOND, width: Math.max(2, (c.end - c.start) * PX_PER_SECOND - 3) }}
              onClick={() => playback.seek(c.start)}
              tabIndex={-1}
            >
              {chordLabel(c, semitones, flatsAt(c.start))}
            </button>
          ))}
        </div>
        <div className="ticker-head" />
      </div>

      <canvas
        ref={canvasRef}
        className="waveform"
        aria-label="Waveform: click to seek, drag to set a loop"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { start: timeAt(e.clientX), moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const t = timeAt(e.clientX)
          if (Math.abs(t - d.start) > duration * 0.005) {
            d.moved = true
            playback.setLoop({ a: Math.min(d.start, t), b: Math.max(d.start, t), on: false })
          }
        }}
        onPointerUp={() => {
          const d = drag.current
          drag.current = null
          if (!d) return
          if (d.moved) {
            const { a: la, b: lb } = playback.state.loop
            if (la === null || lb === null) return playback.seek(d.start) // too short to loop
            const snapped = { a: playback.snapToBeat(la), b: playback.snapToBeat(lb) }
            // Both ends near one beat would leave nothing between them: then they stay as drawn.
            const next = snapped.b - snapped.a < MIN_LOOP ? { a: la, b: lb } : snapped
            playback.setLoop({ ...next, on: true })
            playback.seek(next.a)
          } else playback.seek(d.start)
        }}
      />

      <div className="transport">
        <span className="time" ref={timeRef}>
          0:00
        </span>
        <div className="transport-buttons">
          <button className="icon-btn" aria-label="Back 5 seconds" title="Back 5 s (←)" onClick={() => playback.seek(playback.time() - 5)}>
            <Back5Icon width={28} height={28} />
          </button>
          <button className="play" aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" onClick={() => playback.toggle()} disabled={loading}>
            {playing ? <PauseIcon width={26} height={26} /> : <PlayIcon width={26} height={26} />}
          </button>
          <button className="icon-btn" aria-label="Forward 5 seconds" title="Forward 5 s (→)" onClick={() => playback.seek(playback.time() + 5)}>
            <Forward5Icon width={28} height={28} />
          </button>
        </div>
        <span className="time right">{formatTime(duration)}</span>
      </div>
      {loading && <span className="loading">Changing key… the first time takes a few seconds</span>}
      {loop.a !== null && loop.b !== null && (
        <span className="loop-info">
          Loop {formatTime(loop.a)} → {formatTime(loop.b)}
        </span>
      )}
    </section>
  )
}

// ---------------------------------------------------------------- mixer

function Mixer({ song }: { song: Song }) {
  const playing = usePlayback((p) => p.tracks)
  const byName = new Map(playing.map((t) => [t.name, t]))
  const tracks = orderStems([...byName.keys()], song.stem_kinds ?? {}).map((id) => byName.get(id)!)
  const kindName = new Map(STEM_KINDS)
  // What a package's stem is, when its name doesn't already say ("Other" → Aux, "Kick 2" → Drums).
  const kindLabel = (id: string) => {
    const kind = kindName.get(song.stem_kinds?.[id] ?? '')
    const name = (song.stem_names?.[id] ?? id).toLowerCase()
    return song.mode === 'stems' && kind && !name.includes(kind.toLowerCase()) ? <small className="kind">{kind}</small> : null
  }
  return (
    <section className="panel">
      <h2>Mixer</h2>
      {tracks.map((t) => (
        <div className="stem" key={t.name}>
          <span className="name" title={song.stem_names?.[t.name]}>
            {stemName(song, t.name)}
            {kindLabel(t.name)}
          </span>
          <button className={`toggle mute ${t.muted ? 'on' : ''}`} title={`Mute ${t.name}`} onClick={() => playback.setTrack(t.name, { muted: !t.muted })}>
            M
          </button>
          <button className={`toggle solo ${t.solo ? 'on' : ''}`} title={`Solo ${t.name}`} onClick={() => playback.setTrack(t.name, { solo: !t.solo })}>
            S
          </button>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.01}
            value={t.volume}
            aria-label={`${t.name} volume`}
            onChange={(e) => playback.setTrack(t.name, { volume: Number(e.target.value) })}
            onDoubleClick={() => playback.setTrack(t.name, { volume: 1 })}
          />
        </div>
      ))}
      {tracks.length === 1 && song.mode !== 'stems' && (
        <p className="hint">This song wasn’t split into stems. Add it again with separation on to mix vocals, drums and bass.</p>
      )}
      {song.warning && <p className="hint warning">{song.warning}</p>}
    </section>
  )
}

// ---------------------------------------------------------------- practice

function Practice({ song }: { song: Song }) {
  const semitones = usePlayback((p) => p.semitones)
  const speed = usePlayback((p) => p.speed)
  const metronome = usePlayback((p) => p.metronome)
  const metronomeVolume = usePlayback((p) => p.metronomeVolume)
  const countIn = usePlayback((p) => p.countIn)
  const loop = usePlayback((p) => p.loop)
  const level = useApp((s) => s.settings.chordLevel)
  const [format, setFormat] = useState<ExportOptions['format']>('mp3')
  const [exporting, setExporting] = useState(false)

  const exportMix = async () => {
    setExporting(true)
    const gains = playback.effectiveGains()
    const parts = [
      semitones ? `${semitones > 0 ? '+' : ''}${semitones}` : '',
      speed !== 1 ? `${Math.round(speed * 100)}%` : '',
      ...Object.entries(gains)
        .filter(([, v]) => v === 0)
        .map(([k]) => `no ${stemName(song, k)}`),
    ].filter(Boolean)
    try {
      const name = format === 'player' ? await playerPackageName(song.id, semitones, speed) : `${song.title}${parts.length ? ` (${parts.join(', ')})` : ''}.${format}`
      const saved = await saveFromApi(exportPath(song.id, { semitones, speed, volumes: gains, format }), name)
      if (saved) toast(`Exported ${name}`)
    } catch (e) {
      toast(errorMessage(e), true)
    } finally {
      setExporting(false)
    }
  }

  return (
    <section className="panel controls">
      <h2>Practice</h2>
      <div className="control">
        <span className="label">Pitch</span>
        <div className="stepper">
          <button aria-label="Pitch down" onClick={() => void playback.setPitch(semitones - 1)}>
            −
          </button>
          <output>{semitones > 0 ? `+${semitones}` : semitones}</output>
          <button aria-label="Pitch up" onClick={() => void playback.setPitch(semitones + 1)}>
            +
          </button>
          <button className="text-btn small" disabled={!semitones} onClick={() => void playback.setPitch(0)}>
            Reset
          </button>
        </div>
      </div>
      <div className="control">
        <label className="label" htmlFor="speed">
          Speed <output>{Math.round(speed * 100)}%</output>
        </label>
        <div className="row">
          <input id="speed" type="range" min={MIN_SPEED} max={MAX_SPEED} step={0.05} value={speed} onChange={(e) => playback.setSpeed(Number(e.target.value))} />
          <button className="text-btn small" disabled={speed === 1} onClick={() => playback.setSpeed(1)}>
            Reset
          </button>
        </div>
      </div>
      <div className="control">
        <span className="label">Chords</span>
        <div className="segmented" role="radiogroup" aria-label="Chord detail">
          {LEVELS.map((l) => (
            <button key={l.key} role="radio" aria-checked={level === l.key} className={level === l.key ? 'active' : ''} onClick={() => updateSettings({ chordLevel: l.key })}>
              {l.label}
            </button>
          ))}
        </div>
      </div>
      <div className="control row">
        <Switch checked={metronome} onChange={(v) => playback.setMetronome(v)} label="Metronome" />
        <input type="range" min={0} max={1} step={0.05} value={metronomeVolume} aria-label="Metronome volume" onChange={(e) => playback.setMetronomeVolume(Number(e.target.value))} />
      </div>
      <div className="control row">
        <Switch checked={countIn} onChange={(v) => playback.setCountIn(v)} label="Count-in (1 bar)" />
      </div>
      <div className="control">
        <span className="label">Loop</span>
        <div className="row wrap">
          <button onClick={() => playback.setLoopPoint('a')}>Set A</button>
          <button onClick={() => playback.setLoopPoint('b')}>Set B</button>
          <Switch checked={loop.on} disabled={loop.a === null || loop.b === null} onChange={() => playback.toggleLoop()} label="Loop" />
          <button className="text-btn small" disabled={loop.a === null && loop.b === null} onClick={() => playback.setLoop({ a: null, b: null, on: false })}>
            Clear
          </button>
        </div>
      </div>
      <div className="control">
        <span className="label">Export</span>
        <div className="row">
          <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)} aria-label="Export format">
            <option value="mp3">MP3</option>
            <option value="wav">WAV</option>
            <option value="m4a">M4A</option>
            <option value="player">Stems for Player</option>
          </select>
          <button className="pill-btn accent" disabled={exporting} onClick={() => void exportMix()}>
            {exporting ? 'Rendering…' : format === 'player' ? 'Export Stems…' : 'Export Mix…'}
          </button>
        </div>
        <span className="hint">
          {format === 'player'
            ? 'A zip of every stem with a click on the song’s beats, in the pitch and speed you hear now. Import it in Player as it is: its name gives Player the key and tempo.'
            : 'Uses the mixer, pitch and speed you hear now.'}
        </span>
      </div>
    </section>
  )
}

