import { useRef, useState } from 'react'

import { Linking, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { linkProblemMessage, stagePairLink } from '@/features/pairing/pending-link'
import { RADIUS } from '@/theme/identity'

export default function ScanScreen() {
  const insets = useSafeAreaInsets()
  const { t } = useLingui()
  const [permission, requestPermission] = useCameraPermissions()
  const [problem, setProblem] = useState<string | null>(null)
  const handled = useRef(false)

  if (!permission) return <View style={{ flex: 1, backgroundColor: '#000000' }} />

  if (!permission.granted)
    return (
      <View style={{ flex: 1, paddingTop: insets.top + 44 }}>
        <StateView
          title={t`Camera access`}
          message={t`Mood Code uses the camera only to read the pairing code on your computer’s screen.`}
          action={
            permission.canAskAgain
              ? { label: t`Allow camera`, onPress: () => void requestPermission() }
              : { label: t`Open Settings`, onPress: () => void Linking.openSettings() }
          }
        >
          <Button label={t`Paste the link instead`} onPress={() => router.back()} />
        </StateView>
      </View>
    )

  return (
    <View style={{ flex: 1, backgroundColor: '#000000' }}>
      <CameraView
        style={{ flex: 1 }}
        facing='back'
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (handled.current) return
          const result = stagePairLink(data)
          if (!result.ok) {
            setProblem(linkProblemMessage(t, result.problem))
            return
          }
          handled.current = true
          router.replace('/pair')
        }}
      />
      <View
        pointerEvents='none'
        style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          style={{
            width: 250,
            height: 250,
            borderRadius: RADIUS,
            borderWidth: 3,
            borderColor: 'rgba(255,255,255,0.85)'
          }}
        />
      </View>
      <View
        style={{ position: 'absolute', left: 24, right: 24, bottom: insets.bottom + 32, gap: 6, alignItems: 'center' }}
      >
        <Txt color='#FFFFFF' weight='semibold' style={{ textAlign: 'center' }}>
          {problem ?? t`Point the camera at the code in Settings → Devices`}
        </Txt>
      </View>
    </View>
  )
}
