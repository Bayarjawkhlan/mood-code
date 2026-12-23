import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { LeftOutFiles, Refusal, SearchCaution } from '@/lib/ipc'
import { CaseSensitiveIcon, RegexIcon, WholeWordIcon } from 'lucide-react'

export const SEARCH_DEBOUNCE_MS = 250

// Longer than an agent's burst of writes, so one edit of many files is one new look.
export const REFRESH_DEBOUNCE_MS = 400

// Past this many changed files, looking at everything again is cheaper.
export const MAX_REFRESHED_FILES = 500

export const LISTED_MATCHES = 20_000

export const ROW_HEIGHT = 22

export const SEARCH_TOGGLES = [
  { id: 'matchCase', label: msg`Match case`, icon: CaseSensitiveIcon },
  { id: 'wholeWord', label: msg`Whole word`, icon: WholeWordIcon },
  { id: 'isRegex', label: msg`Use regular expression`, icon: RegexIcon }
] as const

export const CAUTION_LABELS: Record<SearchCaution, MessageDescriptor> = {
  lockFile: msg`Lock file, so it starts unticked`,
  generated: msg`Generated file, so it starts unticked`,
  minified: msg`Minified file, so it starts unticked`,
  notTheName: msg`Something other than the name stands there, so it starts unticked`
}

export const REFUSAL_LABELS: Record<Refusal['type'], MessageDescriptor> = {
  changed: msg`Changed in the meantime`,
  missing: msg`No longer there`,
  readOnly: msg`Read-only`,
  outside: msg`Outside the project`,
  hardLink: msg`Also known by another name (hard link)`,
  git: msg`Git’s own file`,
  package: msg`Part of an installed package`,
  tooLarge: msg`Larger than 20 MB`,
  binary: msg`Not a text file`,
  encoding: msg`Unknown text encoding`,
  slow: msg`The pattern takes too long here`,
  stopped: msg`Stopped before its turn`,
  invalid: msg`The change no longer fits`,
  exists: msg`Something else already has that name`,
  unsaved: msg`Has unsaved text in the editor`,
  failed: msg`Could not be written`
}

export const LEFT_OUT_LABELS: Record<LeftOutFiles['reason'], MessageDescriptor> = {
  tooLarge: msg`Larger than 20 MB`,
  binary: msg`Not text`,
  encoding: msg`Unknown text encoding`,
  slow: msg`The pattern takes too long here`,
  link: msg`Links to folders outside the project`,
  unreadable: msg`Could not be read`
}
