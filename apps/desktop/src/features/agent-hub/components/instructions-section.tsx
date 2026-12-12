import { Trans, useLingui } from '@lingui/react/macro'
import { Segmented } from '@/components/segmented'
import { baseName } from '@/features/files/paths'
import type { HubFile } from '@/lib/ipc'
import { INSTRUCTION_FILTERS } from '../constants'
import { findFile, visibleGroups } from '../filter'
import { useHub } from '../store'
import { createHubFile } from '../utils'
import { AgentTags } from './agent-tag'
import { FileList } from './file-list'
import { HubEditor } from './hub-editor'
import { ListColumn, NoFileOpen } from './list-column'

const template = (file: HubFile) => {
  switch (baseName(file.path)) {
    case 'main.md':
      return '# Shared instructions\n\nEvery agent on this Mac reads this file.\n'
    case 'README.md':
      return '# Shared agent folder\n\n`skills/` holds the skills every agent reads.\n'
    default:
      return '# Instructions\n'
  }
}

export const InstructionsSection = () => {
  const { t } = useLingui()
  const groups = useHub((state) => state.groups.instructions)
  const query = useHub((state) => state.query)
  const agent = useHub((state) => state.agent)
  const filter = useHub((state) => state.instructionFilter)
  const setFilter = useHub((state) => state.setInstructionFilter)
  const open = useHub((state) => state.open)

  const shown = visibleGroups(groups ?? [], query, agent, filter)
  const openFile = findFile(groups, open?.path)
  return (
    <div className='flex min-h-0 min-w-0 flex-1'>
      <ListColumn
        placeholder={t`Search instructions`}
        top={
          <Segmented value={filter} options={INSTRUCTION_FILTERS} onChange={setFilter} className='w-full *:flex-1' />
        }
      >
        <FileList groups={shown} onCreate={(file) => void createHubFile(file.path, template(file))} />
      </ListColumn>
      {open ? (
        <HubEditor
          meta={
            <>
              <span className='label'>
                <Trans>Read by</Trans>
              </span>
              <AgentTags ids={openFile?.readers ?? []} />
              {openFile?.readers.length === 0 ? (
                <span className='text-muted-foreground'>
                  <Trans>No agent reads it yet</Trans>
                </span>
              ) : null}
              <span className='text-muted-foreground'>
                <Trans>Markdown</Trans>
              </span>
            </>
          }
        />
      ) : (
        <NoFileOpen />
      )}
    </div>
  )
}
