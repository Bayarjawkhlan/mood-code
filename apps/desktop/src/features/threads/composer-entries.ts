import type { ComposerCommand } from '@/features/composer/types'
import { commandName } from '@/features/composer/utils'
import type { Catalog } from '@/lib/ipc'
import { AUTOMATE_ENTRY, JOB_ENTRY, SIDE_QUESTION_ENTRY } from './constants'

// The CLI's own `/btw` gives way to the side question of the composer.
export const cliEntries = (catalog: Catalog | undefined): Array<ComposerCommand> =>
  (catalog?.commands ?? []).filter((command) => commandName(command) !== SIDE_QUESTION_ENTRY.name)

type EntrySources = {
  // The other computer handles its own `/` commands.
  isLocal: boolean
  hasSideQuestion: boolean
  cli: ReadonlyArray<ComposerCommand>
  plugins: ReadonlyArray<ComposerCommand>
}

export const composerEntries = ({ isLocal, hasSideQuestion, cli, plugins }: EntrySources): Array<ComposerCommand> => [
  ...(isLocal && hasSideQuestion ? [SIDE_QUESTION_ENTRY] : []),
  ...(isLocal ? [AUTOMATE_ENTRY, JOB_ENTRY] : []),
  ...cli,
  ...plugins
]
