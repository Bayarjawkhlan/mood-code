import { useRef, useState } from 'react'

import { Alert } from 'react-native'

import { msg } from '@lingui/core/macro'
import { getLocales } from 'expo-localization'
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition'

import { dictationLocale } from '@/lib/dictation-locale'
import { i18n } from '@/locales/i18n'

// Codes the user caused (stopping, saying nothing) end dictation quietly.
const QUIET_ERRORS = new Set(['aborted', 'no-speech', 'speech-timeout'])

function joined(before: string, spoken: string) {
  if (!before) return spoken
  return /\s$/.test(before) ? before + spoken : `${before} ${spoken}`
}

async function phoneDictationLocale() {
  const phoneTag = getLocales()[0]?.languageTag ?? 'en-US'
  const { locales, installedLocales } = await ExpoSpeechRecognitionModule.getSupportedLocales({})
  return dictationLocale(phoneTag, [...installedLocales, ...locales]) ?? phoneTag
}

// `language` is a BCP 47 tag; null follows the phone's first language.
export function useDictation(text: string, onText: (text: string) => void, language: string | null) {
  const [listening, setListening] = useState(false)
  const before = useRef('')

  useSpeechRecognitionEvent('result', (event) => {
    const spoken = event.results[0]?.transcript ?? ''
    if (spoken) onText(joined(before.current, spoken))
  })
  useSpeechRecognitionEvent('end', () => setListening(false))
  useSpeechRecognitionEvent('error', (event) => {
    setListening(false)
    if (!QUIET_ERRORS.has(event.error)) Alert.alert(i18n._(msg`Dictation stopped`), event.message)
  })

  const start = async () => {
    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      Alert.alert(i18n._(msg`Dictation unavailable`), i18n._(msg`This phone has no speech recognition turned on.`))
      return
    }
    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync()
    if (!permission.granted) {
      Alert.alert(
        i18n._(msg`Dictation needs permission`),
        i18n._(msg`Allow the microphone and speech recognition for Mood Code in Settings.`)
      )
      return
    }
    before.current = text
    setListening(true)
    ExpoSpeechRecognitionModule.start({
      lang: language ?? (await phoneDictationLocale()),
      interimResults: true,
      continuous: true,
      addsPunctuation: true
    })
  }

  const stop = () => ExpoSpeechRecognitionModule.stop()

  return { listening, toggle: () => (listening ? stop() : void start()), stop }
}
