import { CAPABILITY_INBOX } from '@mood-code/protocol'
import { Redirect } from 'expo-router'

import { useKnownCapability } from '@/stores/connection'

export default function StartScreen() {
  const hasInbox = useKnownCapability(CAPABILITY_INBOX)
  return <Redirect href={hasInbox ? '/inbox' : '/threads'} />
}
