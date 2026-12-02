/** The audio and video files KeyFinder takes as songs (the same lists as electron/main.ts's dialogs). */
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a', 'aac', 'aif', 'aiff', 'ogg', 'oga', 'opus', 'wma', 'alac', 'caf']
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', '3gp']

const MEDIA = new Set([...AUDIO_EXTENSIONS, ...VIDEO_EXTENSIONS])

/**
 * Whether what's being added arrives as stems (a zip, or a folder) rather than a song to separate.
 * Anything but a known audio or video file counts: a folder's name can look like it has an
 * extension ("Goodness of God-Victory-Ab-63.00bpm", "Stems v1.2"), so the name alone can't say.
 */
export function isPackage(name: string): boolean {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot <= 0 || !MEDIA.has(base.slice(dot + 1).toLowerCase())
}
