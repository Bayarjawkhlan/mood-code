import { beforeEach, describe, expect, it } from 'vitest'
import { useLayout } from './store'

const initial = useLayout.getState()

describe('IDE view', () => {
  beforeEach(() => useLayout.setState(initial, true))

  it('opens a closed right sidebar on Files and closes it again on the way out', () => {
    useLayout.setState({ rightSidebarOpen: false, rightSidebarTab: 'git', terminalOpen: true })
    useLayout.getState().toggleIdeView()
    expect(useLayout.getState()).toMatchObject({ rightSidebarOpen: true, rightSidebarTab: 'files', terminalOpen: true })
    useLayout.getState().setRightSidebarTab('scripts')
    useLayout.getState().toggleIdeView()
    expect(useLayout.getState()).toMatchObject({
      ideView: null,
      rightSidebarOpen: false,
      rightSidebarTab: 'git',
      terminalOpen: true
    })
  })

  it('keeps an open right sidebar on its tab and leaves the tab picked while on', () => {
    useLayout.setState({ rightSidebarOpen: true, rightSidebarTab: 'git' })
    useLayout.getState().toggleIdeView()
    expect(useLayout.getState().rightSidebarTab).toBe('git')
    useLayout.getState().toggleRightSidebar()
    useLayout.getState().setRightSidebarTab('files')
    useLayout.getState().leaveIdeView()
    expect(useLayout.getState()).toMatchObject({ ideView: null, rightSidebarOpen: true, rightSidebarTab: 'files' })
  })

  it('never touches the threads sidebar flag, and showing that sidebar leaves IDE view', () => {
    useLayout.setState({ sidebarOpen: false })
    useLayout.getState().toggleIdeView()
    expect(useLayout.getState().sidebarOpen).toBe(false)
    useLayout.getState().toggleSidebar()
    expect(useLayout.getState()).toMatchObject({ ideView: null, sidebarOpen: true })
    const before = useLayout.getState()
    useLayout.getState().leaveIdeView()
    expect(useLayout.getState()).toBe(before)
  })
})
