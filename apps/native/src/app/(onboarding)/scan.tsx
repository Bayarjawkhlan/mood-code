import { useRef, useState } from 'react'

import { Linking, View } from 'react-native'

import { CameraView, useCameraPermissions } from 'expo-camera'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { PillButton, StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { linkProblemMessage, stagePairLink } from '@/features/pairing/pending-link'

export default function ScanScreen() {
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [problem, setProblem] = useState<string | null>(null)
  const handled = useRef(false)

  if (!permission) return <View style={{ flex: 1, backgroundColor: '#000000' }} />

  if (!permission.granted)
    return (
      <View style={{ flex: 1, paddingTop: insets.top + 44 }}>
        <StateView
          title='Camera access'
          message="Mood Code uses the camera only to read the pairing code on your computer's screen."
          action={
            permission.canAskAgain
              ? { label: 'Allow camera', onPress: () => void requestPermission() }
              : { label: 'Open Settings', onPress: () => void Linking.openSettings() }
          }
        >
          <PillButton label='Paste the link instead' onPress={() => router.back()} />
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
            setProblem(linkProblemMessage(result.problem))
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
            borderRadius: 34,
            borderCurve: 'continuous',
            borderWidth: 3,
            borderColor: 'rgba(255,255,255,0.85)'
          }}
        />
      </View>
      <View
        style={{ position: 'absolute', left: 24, right: 24, bottom: insets.bottom + 32, gap: 6, alignItems: 'center' }}
      >
        <Txt color='#FFFFFF' weight='semibold' style={{ textAlign: 'center' }}>
          {problem ?? 'Point the camera at the code in Settings → Devices'}
        </Txt>
      </View>
    </View>
  )
}
