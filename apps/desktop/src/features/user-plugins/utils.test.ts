import { beforeEach, expect, it, vi } from 'vitest'
import type { PluginReview, UserPlugin } from '@/lib/ipc'
import { useUserPlugins } from './store'
import { checkForUpdate, inspectLink } from './utils'

const { ipc, toast } = vi.hoisted(() => {
  vi.stubGlobal('document', { documentElement: { style: {} } })
  return {
    ipc: {
      homeDir: () => Promise.resolve('/home'),
      userPluginCheckUpdate: vi.fn(),
      userPluginUpdate: vi.fn(),
      userPluginInspectGit: vi.fn(),
      userPluginInspectCancel: vi.fn(),
      userPluginDiscard: vi.fn()
    },
    toast: Object.assign(vi.fn(), { loading: vi.fn(() => 1), dismiss: vi.fn(), success: vi.fn(), error: vi.fn() })
  }
})
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/ipc', () => ({ ipc }))

const review = { token: 'token' } as PluginReview
const plugin = { id: 'one', name: 'One' } as UserPlugin

beforeEach(() => {
  vi.clearAllMocks()
  useUserPlugins.setState({ review: null })
  ipc.userPluginInspectCancel.mockResolvedValue(undefined)
  ipc.userPluginDiscard.mockResolvedValue(undefined)
})

it('updates from the button of the new version toast', async () => {
  ipc.userPluginCheckUpdate.mockResolvedValue({ label: 'v2', commit: 'c' })
  ipc.userPluginUpdate.mockResolvedValue(review)
  await checkForUpdate(plugin)
  const options = toast.mock.calls[0]?.[1] as { action: { onClick: () => void } }
  options.action.onClick()
  await vi.waitFor(() => expect(useUserPlugins.getState().review).toBe(review))
  expect(ipc.userPluginUpdate).toHaveBeenCalledWith('one')
})

it('cancels the running download and drops a review that still arrives', async () => {
  let arrive: (value: PluginReview) => void = () => undefined
  ipc.userPluginInspectGit.mockReturnValue(new Promise<PluginReview>((resolve) => (arrive = resolve)))
  const controller = new AbortController()
  const done = inspectLink('a/b', controller.signal)
  controller.abort()
  expect(ipc.userPluginInspectCancel).toHaveBeenCalledWith(ipc.userPluginInspectGit.mock.calls[0]?.[1])
  arrive(review)
  await expect(done).resolves.toBeNull()
  expect(ipc.userPluginDiscard).toHaveBeenCalledWith('token')
  expect(useUserPlugins.getState().review).toBeNull()
})

it('says nothing about a download that was cancelled', async () => {
  const controller = new AbortController()
  ipc.userPluginInspectGit.mockImplementation(() => {
    controller.abort()
    return Promise.reject(new Error('The download was cancelled.'))
  })
  await expect(inspectLink('a/b', controller.signal)).resolves.toBeNull()
  expect(toast.error).not.toHaveBeenCalled()
})
