import { msg } from '@lingui/core/macro'
import { CaseSensitiveIcon, RegexIcon, WholeWordIcon } from 'lucide-react'

export const SEARCH_DEBOUNCE_MS = 250

export const SEARCH_TOGGLES = [
  { id: 'matchCase', label: msg`Match case`, icon: CaseSensitiveIcon },
  { id: 'wholeWord', label: msg`Whole word`, icon: WholeWordIcon },
  { id: 'isRegex', label: msg`Use regular expression`, icon: RegexIcon }
] as const
