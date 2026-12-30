/** The longest file name suggested, its ending included. */
const MAX_NAME = 180

/** A file name safe on Windows and macOS. A long one is shortened before its ending (".wav"), which stays. */
export function cleanName(name: unknown, fallback: string): string {
  if (typeof name !== 'string' || !name.trim()) return fallback
  const clean = name.replace(/[\\/:*?"<>|]+/g, ' ')
  if (clean.length <= MAX_NAME) return clean
  const ext = /\.[a-z0-9]{1,5}$/i.exec(clean)?.[0] ?? ''
  return clean.slice(0, MAX_NAME - ext.length).trimEnd() + ext
}
