import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, isPackage } from './media'

describe('what arrives as stems', () => {
  it('knows songs from zips and folders, whatever the folder is called', () => {
    for (const p of ['/Users/x/song.mp3', 'C:\\Music\\Song.FLAC', 'clip.mov', 'Live v1.2.wav']) expect(isPackage(p)).toBe(false)
    for (const p of ['/Users/x/Goodness of God-Victory-Ab-63.00bpm', '/Users/x/Stems v1.2', '/Users/x/My Stems', 'Song.zip', 'C:\\Stems\\Song'])
      expect(isPackage(p)).toBe(true)
  })

  it('uses the same lists as the desktop app’s file dialogs', () => {
    const main = readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8')
    const list = (name: string) => JSON.parse((new RegExp(`const ${name} = (\\[[^\\]]*\\])`).exec(main)?.[1] ?? '[]').replace(/'/g, '"'))
    expect(list('AUDIO_EXTENSIONS')).toEqual(AUDIO_EXTENSIONS)
    expect(list('VIDEO_EXTENSIONS')).toEqual(VIDEO_EXTENSIONS)
  })
})
