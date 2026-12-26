import { useEffect, useState } from 'react'

import type { AutomationTemplateView, EnvironmentChoice, ProviderView } from '@mood-code/protocol'

import { request } from '@/connection/session'

type Choices = {
  templates: AutomationTemplateView[]
  environments: EnvironmentChoice[]
  timeZone: string | null
  providers: ProviderView[]
}

const EMPTY: Choices = { templates: [], environments: [], timeZone: null, providers: [] }

// Without them an automation can still be edited: its agent and computer then stay as they are.
export function useChoices(connected: boolean) {
  const [choices, setChoices] = useState(EMPTY)
  useEffect(() => {
    if (!connected) return
    let live = true
    const add = (patch: Partial<Choices>) => {
      if (live) setChoices((current) => ({ ...current, ...patch }))
    }
    request({ type: 'listAutomationTemplates' }).then(
      ({ templates, environments, timeZone }) => add({ templates, environments, timeZone }),
      () => undefined
    )
    request({ type: 'newThreadOptions' }).then(
      ({ providers }) => add({ providers }),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [connected])
  return choices
}
