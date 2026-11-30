/**
 * A processing song's percentage and time left. The engine estimates the seconds left each time
 * the song moves on (eta.py); between its updates the time counts down here, from when the
 * estimate arrived (this computer's clock, which may not be the engine's).
 */

const received = new Map<string, { key: string; at: number }>()

/** Seconds left for song ``id`` now, or null when the engine has no estimate (yet). */
export function secondsLeft(id: string, eta: number | null | undefined, progress: number, now = Date.now()): number | null {
  if (eta === null || eta === undefined || !Number.isFinite(eta)) {
    received.delete(id)
    return null
  }
  const key = `${eta}:${progress}`
  let seen = received.get(id)
  if (!seen || seen.key !== key) {
    seen = { key, at: now }
    received.set(id, seen)
  }
  return Math.max(0, eta - (now - seen.at) / 1000)
}

export const percent = (progress: number) => `${Math.min(99, Math.max(0, Math.floor(progress * 100)))}%`

/** "about 40 s left", "about 3 min left", "about 1 h 20 min left"; "almost done" at the end. */
export function formatLeft(seconds: number): string {
  if (seconds < 8) return 'almost done'
  if (seconds < 55) return `about ${Math.max(10, Math.round(seconds / 10) * 10)} s left`
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return `about ${minutes} min left`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `about ${h} h${m ? ` ${m} min` : ''} left`
}

/** When it should be done, as a time of day ("3:42 PM"), or with the day when that's not today. */
export function formatDoneAt(seconds: number, now = Date.now()): string {
  const done = new Date(now + seconds * 1000)
  const time = done.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return done.toDateString() === new Date(now).toDateString()
    ? time
    : `${done.toLocaleDateString([], { weekday: 'short' })} ${time}`
}
