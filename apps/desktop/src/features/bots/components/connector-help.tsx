import { Trans } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { useHub } from '@/features/agent-hub/store'
import { providerLabel } from '@/features/models/utils'
import { useSettingsPage } from '@/features/settings/store'
import { openPage } from '@/features/shell/utils'
import { isConnectedOnly } from '../connectors'
import type { ConnectorFacts } from '../connectors'
import { useBots } from '../store'
import { CONNECTORS } from '../templates/constants'
import type { Connector } from '../types'

export const ConnectorHelp = ({ connector, facts }: { connector: Connector; facts: ConnectorFacts }) => {
  const navigate = useNavigate()
  const setDialog = useBots((state) => state.setDialog)

  const handleGithub = () => {
    setDialog(null)
    useSettingsPage.getState().open('sourceControl')
  }

  const handleHub = () => {
    setDialog(null)
    useHub.getState().setSection('configs')
    openPage('skills', navigate)
  }

  if (connector === 'github') {
    return (
      <p className='text-[12.5px] text-fg2'>
        <Trans>
          Mood Code reads GitHub through the gh command.{' '}
          <button type='button' className='path-link' onClick={handleGithub}>
            Install it or sign in
          </button>
          .
        </Trans>
      </p>
    )
  }
  const label = CONNECTORS.find((item) => item.id === connector)?.label ?? connector
  if (isConnectedOnly(connector, facts))
    return (
      <p className='text-[12.5px] text-fg2'>
        <Trans>
          Mood Code is connected to {label}, so people can start the bot there and it answers there. To read older
          messages or issues by itself it needs an MCP server too.{' '}
          <button type='button' className='path-link' onClick={handleHub}>
            Add one in Agent Hub
          </button>
        </Trans>
      </p>
    )
  const agent = facts.agent === null ? '' : providerLabel(facts.agent)
  return (
    <p className='text-[12.5px] text-fg2'>
      <Trans>
        {agent} has no MCP server for {label} on this Mac.{' '}
        <button type='button' className='path-link' onClick={handleHub}>
          Add one in Agent Hub
        </button>
        . A connector you added on the agent’s website works too, but Mood Code cannot see it.
      </Trans>
    </p>
  )
}
