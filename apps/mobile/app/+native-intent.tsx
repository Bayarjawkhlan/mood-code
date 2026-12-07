import { stagePairLink } from '@/features/pairing/pending-link'

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  if (path.startsWith('moodcode://pair')) {
    stagePairLink(path)
    return '/pair'
  }
  return path
}
