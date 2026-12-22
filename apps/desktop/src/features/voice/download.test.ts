import { beforeEach, describe, expect, it } from 'vitest'
import type { VoiceDownload, VoiceModelInfo } from '@/lib/ipc'
import { canHear, downloadFraction, downloadOf, downloadResult, isMicWaiting, languageCode } from './download'
import { useVoice } from './store'

const model = (id: string, installed: boolean, languages: Array<string> | null = null): VoiceModelInfo => ({
  id,
  installed,
  sizeBytes: 200,
  partialBytes: 0,
  languages
})

const running: VoiceDownload = { type: 'running', model: 'small', downloaded: 50, total: 200, phase: 'downloading' }

beforeEach(() => useVoice.setState({ models: null, download: { type: 'idle' }, isNoticeOpen: false }))

describe('the download shared by the card and the composer', () => {
  it('shows one running download in both places', () => {
    useVoice.setState({ models: [model('base', false), model('small', false)], download: running })
    const { download, models } = useVoice.getState()
    expect(downloadOf(download, 'small')).toBe(running)
    expect(downloadOf(download, 'base')).toBeNull()
    expect(isMicWaiting(download, models, 'small')).toBe(true)
    expect(isMicWaiting(download, models, 'base')).toBe(true)
    expect(downloadFraction(download)).toBe(0.25)
  })

  it('keeps the mic usable while another model downloads', () => {
    expect(isMicWaiting(running, [model('base', true), model('small', false)], 'base')).toBe(false)
  })

  it('keeps a failure on its model and frees the mic', () => {
    const failed: VoiceDownload = { type: 'failed', model: 'small', failure: { type: 'connection' } }
    expect(downloadOf(failed, 'small')).toBe(failed)
    expect(isMicWaiting(failed, [model('small', false)], 'small')).toBe(false)
  })
})

describe('downloadResult', () => {
  it('selects the new model only when the selected one is missing', () => {
    expect(downloadResult('small', [model('base', false), model('small', true)], 'base')).toEqual({
      installed: true,
      select: 'small'
    })
    expect(downloadResult('small', [model('base', true), model('small', true)], 'base').select).toBeNull()
  })

  it('selects nothing after a cancel', () => {
    expect(downloadResult('small', [model('base', false), model('small', false)], 'base')).toEqual({
      installed: false,
      select: null
    })
  })
})

describe('canHear', () => {
  it('compares the primary language and lets auto-detect through', () => {
    const english = model('v2', true, ['en'])
    expect(canHear(english, languageCode('en-US'))).toBe(true)
    expect(canHear(english, languageCode('mn_MN'))).toBe(false)
    expect(canHear(english, languageCode(null))).toBe(true)
    expect(canHear(model('base', true), 'mn')).toBe(true)
  })
})
