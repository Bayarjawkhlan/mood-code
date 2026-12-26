import { t } from '@lingui/core/macro'
import { translate } from '@/lib/i18n'
import type { IosMissingReason } from '@/lib/ipc'
import { IOS_MISSING_TEXT } from './constants'

export const iosMissingText = (reason: IosMissingReason, detail: string | null) =>
  [
    translate(IOS_MISSING_TEXT[reason]),
    detail,
    t`Install Xcode from the App Store and open it once to add its simulators.`
  ]
    .filter(Boolean)
    .join(' ')

export const androidMissingText = () =>
  t`The Android emulator was not found. Install Android Studio, then create a virtual device in its Device Manager.`

export const adbMissingText = () =>
  t`adb not found: device states and Shut down are unavailable. Install the SDK’s Platform Tools in Android Studio.`
