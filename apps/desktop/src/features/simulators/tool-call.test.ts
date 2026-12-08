import { describe, expect, it } from 'vitest'
import { simulatorCall } from './tool-call'

const SHOT = 'Device: iPhone 16e (iOS 18.3)\nScreenshot saved to /data/simulator-agent/screenshots/a.png'

describe('simulatorCall', () => {
  it('finds the action in every provider’s tool name', () => {
    expect(simulatorCall('mcp__mood-code__simulator_tap', '{"ref":"@e3"}', null)?.action).toBe('tap')
    expect(simulatorCall('simulator_open_url', 'mood-code', null)?.action).toBe('open_url')
    expect(simulatorCall('Mood-code_simulator_type', '', null)?.action).toBe('type')
    expect(simulatorCall('Tool', 'simulator_screenshot (mood-code MCP Server)', null)?.action).toBe('screenshot')
  })

  it('leaves other tools alone', () => {
    expect(simulatorCall('Bash', 'echo simulator_tap', null)).toBeNull()
    expect(simulatorCall('mcp__other__my_simulator_tapper', '', null)).toBeNull()
    expect(simulatorCall('Read', '/src/simulator_types.ts', null)).toBeNull()
    expect(simulatorCall('mcp__other__simulator_tap', '', null)).toBeNull()
  })

  it('reads the device and the screenshot path from the result', () => {
    const call = simulatorCall('mcp__mood-code__simulator_screenshot', '{}', SHOT)
    expect(call?.device).toBe('iPhone 16e (iOS 18.3)')
    expect(call?.screenshot).toBe('/data/simulator-agent/screenshots/a.png')
    expect(call?.output).toBe('Screenshot saved to /data/simulator-agent/screenshots/a.png')
  })

  it('has no device or screenshot before the result or after an error', () => {
    expect(simulatorCall('simulator_boot', '', null)).toEqual({
      action: 'boot',
      device: null,
      screenshot: null,
      output: ''
    })
    const failed = simulatorCall('simulator_tap', '', 'No simulator is booted.')
    expect(failed?.device).toBeNull()
    expect(failed?.output).toBe('No simulator is booted.')
  })
})
