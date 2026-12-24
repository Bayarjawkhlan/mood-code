import { describe, expect, it, vi } from 'vitest'
import { findMicrophone, isWebDeviceId } from './microphone'

vi.hoisted(() => vi.stubGlobal('document', { documentElement: {} }))
vi.mock('sonner', () => ({ toast: () => undefined }))

describe('a microphone chosen in an older version', () => {
  it('is told from a name', () => {
    expect(isWebDeviceId('1F4C2A9B7E0D3C5A6B8F9E0D1C2B3A4F5E6D7C8B')).toBe(true)
    expect(isWebDeviceId('')).toBe(false)
    expect(isWebDeviceId('MacBook Pro Microphone')).toBe(false)
  })

  it('is found by its name', () => {
    const names = ['MacBook Pro Microphone', 'Microphone (Blue Yeti)', 'HD Pro Webcam C920']
    expect(findMicrophone('MacBook Pro Microphone', names)).toBe('MacBook Pro Microphone')
    expect(findMicrophone('Microphone (Blue Yeti) (046d:0ab7)', names)).toBe('Microphone (Blue Yeti)')
    expect(findMicrophone('HD Pro Webcam C920 Analog Stereo', names)).toBe('HD Pro Webcam C920')
    expect(findMicrophone('AirPods', names)).toBeUndefined()
    expect(findMicrophone('', names)).toBeUndefined()
  })
})
