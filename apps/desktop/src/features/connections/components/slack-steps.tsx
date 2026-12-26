import { Trans, useLingui } from '@lingui/react/macro'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { copyToClipboard } from '@/features/sidebar/utils'
import { CopyIcon, ExternalLinkIcon } from 'lucide-react'
import { SLACK_APPS_URL, slackCreateUrl, slackManifest } from '../slack-manifest'

type StepProps = { number: number; title: ReactNode; children: ReactNode; actions?: ReactNode }

const Step = ({ number, title, children, actions }: StepProps) => (
  <li className='flex gap-2.5'>
    <span aria-hidden className='w-3 shrink-0 text-xs leading-5 text-muted-foreground tabular-nums'>
      {number}
    </span>
    <div className='flex min-w-0 flex-col items-start gap-1.5'>
      <p className='text-[13px] leading-5 text-foreground'>{title}</p>
      <div className='text-xs leading-5 text-pretty text-muted-foreground'>{children}</div>
      {actions ? <div className='flex flex-wrap gap-2'>{actions}</div> : null}
    </div>
  </li>
)

export const SlackSteps = () => {
  const { t } = useLingui()
  return (
    <ol className='flex flex-col gap-3.5'>
      <Step
        number={1}
        title={<Trans>Create the app</Trans>}
        actions={
          <>
            <Button type='button' size='sm' variant='outline' onClick={() => void openUrl(slackCreateUrl())}>
              <ExternalLinkIcon data-icon='inline-start' />
              <Trans>Create it in Slack</Trans>
            </Button>
            <Button
              type='button'
              size='sm'
              variant='ghost'
              onClick={() => void copyToClipboard(slackManifest(), t`Manifest`)}
            >
              <CopyIcon data-icon='inline-start' />
              <Trans>Copy the manifest</Trans>
            </Button>
          </>
        }
      >
        <Trans>
          Slack’s page opens with everything filled in. Choose your workspace, press Next, then Create. If the page is
          empty, press Create New App, choose the manifest option and paste the copied manifest.
        </Trans>
      </Step>
      <Step
        number={2}
        title={<Trans>Install it in your workspace</Trans>}
        actions={
          <Button type='button' size='sm' variant='outline' onClick={() => void openUrl(SLACK_APPS_URL)}>
            <ExternalLinkIcon data-icon='inline-start' />
            <Trans>Open your Slack apps</Trans>
          </Button>
        }
      >
        <Trans>
          On the page of the app, open Install App in the list on the left. Press Install to Workspace, then Allow. Some
          workspaces ask an administrator first.
        </Trans>
      </Step>
      <Step number={3} title={<Trans>Paste its two tokens</Trans>}>
        <Trans>
          The bot token is on the same Install App page after the installation. For the app-level token, open Basic
          Information, go down to App-Level Tokens and generate one with the scope connections:write.
        </Trans>
      </Step>
    </ol>
  )
}
