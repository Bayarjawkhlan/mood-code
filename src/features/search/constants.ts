import { CaseSensitiveIcon, RegexIcon, WholeWordIcon } from 'lucide-react'

export const SEARCH_DEBOUNCE_MS = 250

export const SEARCH_TOGGLES = [
  { id: 'matchCase', label: 'Match case', icon: CaseSensitiveIcon },
  { id: 'wholeWord', label: 'Whole word', icon: WholeWordIcon },
  { id: 'isRegex', label: 'Use regular expression', icon: RegexIcon }
] as const
