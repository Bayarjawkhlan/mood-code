import { msg } from '@lingui/core/macro'

import { confirmIdentity } from '@/features/security/confirm-identity'
import { askFirst } from '@/lib/ask-first'
import { i18n } from '@/locales/i18n'

export async function confirmFullAccess(title: string, message: string, yes = i18n._(msg`Full access`)) {
  return (
    (await askFirst({ title, message, yes, destructive: true })) &&
    (await confirmIdentity(i18n._(msg`Allow Full access`)))
  )
}
