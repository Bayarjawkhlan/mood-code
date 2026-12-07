import { DownloadIcon, ExternalLinkIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { IOS_MISSING_TEXT, LINKS } from '../constants'
import { useSimulators } from '../store'
import { installAndroidStudio, openLink } from '../utils'

type Tone = 'ready' | 'attention' | 'off'

const XCODE_HINT = 'Install Xcode from the App Store and open it once to add its simulators.'

const NO_ADB =
  'adb not found: device states and Shut down are unavailable. Install the SDK’s Platform Tools in Android Studio.'

const NO_EMULATOR =
  'The Android emulator was not found. Install Android Studio, then create a virtual device in its Device Manager.'

type ToolRowProps = {
  name: string
  tone: Tone
  versions: Array<string>
  isMissing: boolean
  description: ReactNode
  action?: ReactNode
}

const ToolRow = ({ name, tone, versions, isMissing, description, action }: ToolRowProps) => (
  <div className="flex items-center gap-6 px-4 py-3">
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] leading-5">
        <span
          aria-hidden
          className={cn(
            'size-2 shrink-0 rounded-full',
            tone === 'ready' && 'bg-git-added',
            tone === 'attention' && 'bg-git-modified',
            tone === 'off' && 'bg-muted-foreground/40'
          )}
        />
        <span className="font-medium text-foreground">{name}</span>
        {versions.map((version) => (
          <code key={version} className="font-mono text-xs text-muted-foreground tabular-nums">
            {version}
          </code>
        ))}
        {isMissing ? (
          <Badge variant="outline" className="text-[11px] text-muted-foreground">
            Missing
          </Badge>
        ) : null}
      </div>
      <div className="text-xs leading-5 text-pretty break-words text-muted-foreground">{description}</div>
    </div>
    {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
  </div>
)

const Command = ({ text }: { text: string }) => (
  <code className="rounded bg-muted px-1 py-px font-mono text-[11px] text-foreground select-text">{text}</code>
)

export const XcodeRow = () => {
  const ios = useSimulators((state) => state.tools?.ios ?? null)

  if (ios?.type === 'unsupported') return null

  if (ios === null) return <ToolRow name="Xcode" tone="off" versions={[]} isMissing={false} description="Checking…" />
  if (ios.type === 'ready') {
    return (
      <ToolRow
        name="Xcode"
        tone="ready"
        versions={ios.xcode ? [ios.xcode] : []}
        isMissing={false}
        description={`simctl available · ${ios.developerDir}`}
      />
    )
  }
  return (
    <ToolRow
      name="Xcode"
      tone="attention"
      versions={[]}
      isMissing
      description={`${IOS_MISSING_TEXT[ios.reason]}${ios.detail ? ` ${ios.detail}` : ''} ${XCODE_HINT}`}
      action={
        <Button variant="outline" size="sm" onClick={() => void openLink(LINKS.xcode)}>
          <ExternalLinkIcon data-icon="inline-start" />
          Get Xcode
        </Button>
      }
    />
  )
}

export const AndroidRow = () => {
  const android = useSimulators((state) => state.tools?.android ?? null)

  if (android === null) {
    return <ToolRow name="Android SDK" tone="off" versions={[]} isMissing={false} description="Checking…" />
  }
  if (android.type === 'ready') {
    const versions = [
      ...(android.emulatorVersion ? [`emulator ${android.emulatorVersion}`] : []),
      ...(android.adbVersion ? [`adb ${android.adbVersion}`] : [])
    ]
    return (
      <ToolRow
        name="Android SDK"
        tone={android.adb ? 'ready' : 'attention'}
        versions={versions}
        isMissing={false}
        description={android.adb ? (android.sdk ?? 'emulator found on the PATH') : NO_ADB}
      />
    )
  }
  const { install } = android
  return (
    <ToolRow
      name="Android SDK"
      tone="attention"
      versions={[]}
      isMissing
      description={
        install ? (
          <>
            The Android emulator was not found. Install runs <Command text={install} />, then open Android Studio once
            to download the SDK and create a virtual device in Device Manager.
          </>
        ) : (
          NO_EMULATOR
        )
      }
      action={
        install ? (
          <Button variant="outline" size="sm" onClick={() => installAndroidStudio(install)}>
            <DownloadIcon data-icon="inline-start" />
            Install
          </Button>
        ) : (
          <Button variant="outline" size="sm" onClick={() => void openLink(LINKS.androidStudio)}>
            <ExternalLinkIcon data-icon="inline-start" />
            Get Android Studio
          </Button>
        )
      }
    />
  )
}
