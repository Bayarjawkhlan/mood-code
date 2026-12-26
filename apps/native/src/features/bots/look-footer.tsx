import { useState } from 'react'

import { Alert, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'

import { Button } from '@/components/button'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { HAIRLINE, RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

export function LookFooter({ threadId, running }: { threadId: string; running: boolean }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [stopping, setStopping] = useState(false)

  const stop = async () => {
    setStopping(true)
    try {
      await request({ type: 'interrupt', threadId })
    } catch (error) {
      Alert.alert(t`Could not stop the turn`, errorMessage(error))
    }
    setStopping(false)
  }

  return (
    <View
      style={{
        padding: 14,
        gap: 12,
        borderRadius: RADIUS,
        borderWidth: HAIRLINE,
        borderColor: theme.line,
        backgroundColor: theme.surfaceGroup
      }}
    >
      <Txt variant='meta' tone='secondary'>
        {t`The bot only reads while it looks around, so you can’t write here. Write in one of its chats instead.`}
      </Txt>
      {running ? <Button label={t`Stop`} fill disabled={stopping} onPress={() => void stop()} /> : null}
    </View>
  )
}
