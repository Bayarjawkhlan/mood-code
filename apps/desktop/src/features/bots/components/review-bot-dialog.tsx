import { Plural, Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { countHidden } from '@mood-code/protocol/hidden'
import { Button } from '@/components/ui/button'
import { useDateFormat } from '@/lib/dates'
import type { FoundPackage } from '@/lib/ipc'
import { ShieldAlertIcon } from 'lucide-react'
import { faceFromName } from '../faces'
import { starterWhenLabel } from '../starter-labels'
import { useBots } from '../store'
import type { PackageFrom } from '../types'
import { BotAvatar } from './bot-avatar'
import { DialogActions, DialogBody, DialogFrame } from './dialog-frame'
import { ReviewText } from './review-text'

type ReviewBotDialogProps = { found: FoundPackage; from: PackageFrom; onClose: () => void }

export const ReviewBotDialog = ({ found, from, onClose }: ReviewBotDialogProps) => {
  const { t } = useLingui()
  useDateFormat()

  const setDialog = useBots((state) => state.setDialog)

  const { name, face, soul, skills, triggers, memory = [] } = found.package
  const hidden = countHidden([
    soul,
    ...skills.map((skill) => skill.text),
    ...triggers.map((trigger) => trigger.prompt),
    ...memory.map((file) => file.text)
  ])
  const source = found.source
  return (
    <DialogFrame
      title={t`Review ${name}`}
      description={t`This is everything in the file.`}
      onBack={() => setDialog({ kind: from })}
      onClose={onClose}
    >
      <DialogBody>
        <div className='flex items-center gap-4 py-4'>
          <BotAvatar face={face ?? faceFromName(name)} size='2xl' />
          <div className='flex min-w-0 flex-col gap-0.5'>
            <p className='text-[15px] font-medium wrap-anywhere'>{name}</p>
            <p className='text-[12.5px] wrap-anywhere text-muted-foreground'>
              {from === 'gallery' ? <Trans>From the plugin {source}</Trans> : <Trans>From {source}</Trans>}
            </p>
          </div>
        </div>
        <div className='flex gap-2.5 rounded-[3px] border border-line bg-panel px-3 py-2.5 text-[12.5px] text-fg2'>
          <ShieldAlertIcon aria-hidden className='mt-0.5 size-4 shrink-0 text-warn' />
          <div className='flex flex-col gap-1'>
            <p>
              <Trans>
                These texts tell an agent on your Mac what to do. Create the bot only if you agree with all of them. Its
                triggers start off, and it gets no projects and the normal access levels.
              </Trans>
            </p>
            {hidden > 0 ? (
              <p className='text-bad'>
                <Plural
                  value={hidden}
                  one='# invisible or direction-changing character is marked in red. Honest files rarely have one.'
                  other='# invisible or direction-changing characters are marked in red. Honest files rarely have them.'
                />
              </p>
            ) : null}
          </div>
        </div>
        <Part title={t`Soul`} note='SOUL.md'>
          <ReviewText text={soul} />
        </Part>
        {skills.map((skill) => (
          <Part key={skill.name} title={t`Skill`} note={skill.name}>
            <ReviewText text={skill.text} />
          </Part>
        ))}
        {triggers.map((trigger, index) => (
          <Part key={index} title={t`Trigger`} note={`${trigger.name} · ${starterWhenLabel(trigger.when)}`}>
            <ReviewText text={trigger.prompt} />
          </Part>
        ))}
        {memory.map((file) => (
          <Part key={file.name} title={t`Memory`} note={file.name}>
            <ReviewText text={file.text} />
          </Part>
        ))}
      </DialogBody>
      <DialogActions>
        <Button type='button' variant='secondary' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type='button' onClick={() => setDialog({ kind: 'create', source: { kind: 'package', found, from } })}>
          <Trans>Continue</Trans>
        </Button>
      </DialogActions>
    </DialogFrame>
  )
}

type PartProps = { title: string; note: string; children: ReactNode }

const Part = ({ title, note, children }: PartProps) => (
  <section className='flex flex-col gap-2 pt-5'>
    <h3 className='flex flex-wrap items-baseline gap-x-2'>
      <span className='label'>{title}</span>
      <span className='text-[13px] wrap-anywhere text-fg2'>{note}</span>
    </h3>
    {children}
  </section>
)
