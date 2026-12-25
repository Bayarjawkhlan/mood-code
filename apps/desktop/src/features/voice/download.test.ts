import { beforeEach, describe, expect, it } from 'vitest'
import type { VoiceDownload, VoiceModelInfo } from '@/lib/ipc'
import {
  canHear,
  downloadFraction,
  downloadOf,
  downloadResult,
  isMicWaiting,
  offeredModel,
  usableModel
} from './download'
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

describe('usableModel', () => {
  const models = [model('base', false), model('v2', true, ['en']), model('small', true)]

  it('keeps an installed selection even when it cannot hear the language', () => {
    expect(usableModel(models, 'v2', 'mn')?.id).toBe('v2')
  })

  it('takes an installed model that hears the language before any download', () => {
    expect(usableModel(models, 'base', 'en')?.id).toBe('v2')
    expect(usableModel(models, 'base', 'mn')?.id).toBe('small')
    expect(usableModel(models.slice(0, 2), 'base', 'mn')).toBeNull()
  })
})

describe('canHear', () => {
  it('compares the primary language and lets auto-detect through', () => {
    const english = model('v2', true, ['en'])
    expect(canHear(english, 'en')).toBe(true)
    expect(canHear(english, 'mn')).toBe(false)
    expect(canHear(english, null)).toBe(true)
    expect(canHear(model('base', true), 'mn')).toBe(true)
  })
})

describe('the offered model', () => {
  const base = model('whisper-base', false)
  const v2 = model('parakeet-tdt-v2', false, ['en'])
  const v3 = model('parakeet-tdt-v3', false, ['en', 'de', 'fr'])
  const all = [base, model('whisper-small', false), v2, v3]
  const offer = (over: Partial<Parameters<typeof offeredModel>[0]>) =>
    offeredModel({ models: all, selected: 'whisper-base', locale: 'en', code: 'en', ...over })

  it('is the best one that hears the app’s and the dictation language', () => {
    expect(offer({})).toBe('parakeet-tdt-v2')
    expect(offer({ locale: 'de' })).toBe('parakeet-tdt-v3')
    expect(offer({ code: 'fr' })).toBe('parakeet-tdt-v3')
    expect(offer({ code: null })).toBe('parakeet-tdt-v3')
    expect(offer({ code: 'ja' })).toBe('whisper-base')
  })

  it('is one that runs on this computer', () => {
    expect(offer({ models: [base] })).toBe('whisper-base')
    expect(offer({ models: null })).toBe('whisper-base')
  })

  it('leaves a model somebody has or picked', () => {
    expect(offer({ models: [model('whisper-base', true), v2, v3] })).toBe('whisper-base')
    expect(offer({ selected: 'whisper-small' })).toBe('whisper-small')
  })
})
