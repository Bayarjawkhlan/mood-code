import { useState } from 'react'

import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { BotSuggestionView } from '@mood-code/protocol'

import { Button } from '@/components/button'
import { Txt } from '@/components/text'
import { dismissSuggestion, startSuggestion } from '@/features/bots/actions'
import { LinkLine, MoreRow, SectionTitle } from '@/features/bots/parts'
import { useConnection } from '@/stores/connection'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const SHOWN = 3

function SuggestionCard({ botId, suggestion }: { botId: string; suggestion: BotSuggestionView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [starting, setStarting] = useState(false)

  const start = async () => {
    setStarting(true)
    await startSuggestion(botId, suggestion)
    setStarting(false)
  }

  return (
    <View
      style={{
        marginHorizontal: 17,
        marginBottom: 10,
        padding: 14,
        gap: 6,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <Txt variant='meta' weight='semibold'>
        {suggestion.title}
      </Txt>
      <Txt variant='small' tone='secondary'>
        {suggestion.why}
      </Txt>
      <LinkLine url={suggestion.link} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 6 }}>
        <Button label={t`Start`} fill disabled={starting || !connected} onPress={() => void start()} />
        <Button
          label={t`Dismiss`}
          fill
          disabled={starting || !connected}
          onPress={() => void dismissSuggestion(botId, suggestion)}
        />
      </View>
    </View>
  )
}

export function Suggestions({ botId, suggestions }: { botId: string; suggestions: BotSuggestionView[] }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  if (suggestions.length === 0) return null
  const hidden = open ? 0 : Math.max(0, suggestions.length - SHOWN)
  return (
    <View>
      <SectionTitle title={t`Suggestions`} count={suggestions.length} />
      {suggestions.slice(0, open ? undefined : SHOWN).map((suggestion) => (
        <SuggestionCard key={suggestion.id} botId={botId} suggestion={suggestion} />
      ))}
      {hidden > 0 ? <MoreRow label={t`Show ${hidden} more`} onPress={() => setOpen(true)} /> : null}
    </View>
  )
}
