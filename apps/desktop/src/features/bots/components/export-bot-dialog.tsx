import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useDateFormat } from '@/lib/dates'
import { useTranslate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import type { Bot, BotPackage } from '@/lib/ipc'
import { faceOf } from '../faces'
import { writePackage } from '../setup'
import { starterWhenLabel } from '../starter-labels'
import { starterOf } from '../starters'
import { skillDescription, skillLabel } from '../templates/skills'
import { BotAvatar } from './bot-avatar'
import { BotField } from './bot-fields'
import { DialogActions, DialogBody, DialogFrame } from './dialog-frame'
import { PartChoice } from './part-choice'
import { ReviewText } from './review-text'

export const ExportBotDialog = ({ bot, onClose }: { bot: Bot; onClose: () => void }) => {
  const { t } = useLingui()
  const translate = useTranslate()
  useDateFormat()

  const [shared, setShared] = useState<BotPackage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [skillsOff, setSkillsOff] = useState<ReadonlyArray<number>>([])
  const [triggersOff, setTriggersOff] = useState<ReadonlyArray<number>>([])
  const [withMemory, setWithMemory] = useState(false)
  const [isWriting, setIsWriting] = useState(false)

  useEffect(() => {
    let isCurrent = true
    ipc
      .botsPackage(bot.id)
      .then((found) => {
        if (!isCurrent) return
        const own = bot.triggers.map(starterOf).filter((trigger) => trigger !== null)
        setShared({
          ...found,
          face: faceOf(bot),
          triggers: [...own, ...found.triggers.filter((trigger) => !own.some((mine) => mine.name === trigger.name))]
        })
      })
      .catch((caught: unknown) => {
        if (isCurrent) setError(caught instanceof Error ? caught.message : String(caught))
      })
    return () => {
      isCurrent = false
    }
    // What is shown is what is written, so a change to the bot while this is open must not slip in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id])

  const handleExport = async () => {
    if (!shared) return
    const { memory, ...rest } = shared
    setIsWriting(true)
    const isWritten = await writePackage(bot, {
      ...rest,
      skills: shared.skills.filter((_, index) => !skillsOff.includes(index)),
      triggers: shared.triggers.filter((_, index) => !triggersOff.includes(index)),
      ...(withMemory && memory && { memory })
    })
    setIsWriting(false)
    if (isWritten) onClose()
  }

  const name = bot.name
  const memory = (shared?.memory ?? []).filter((file) => file.text.trim() !== '')
  return (
    <DialogFrame
      title={t`Export ${name}`}
      description={t`One file anyone with Mood Code can make a bot from.`}
      onClose={onClose}
    >
      <DialogBody>
        <div className='flex items-center gap-4 py-4'>
          <BotAvatar face={faceOf(bot)} size='2xl' />
          <p className='text-[12.5px] text-fg2'>
            <Trans>
              Never in the file: who can ask, access levels, projects, repositories, the home folder and chats. Read the
              texts for names and paths you would not give away.
            </Trans>
          </p>
        </div>
        {error === null ? null : (
          <p role='alert' className='text-[13px] text-bad'>
            {error}
          </p>
        )}
        {shared === null && error === null ? <Spinner className='mx-auto my-6' /> : null}
        {shared ? (
          <>
            <BotField label={t`Soul`}>
              <ReviewText text={shared.soul} className='max-h-60 overflow-y-auto' />
            </BotField>
            {shared.skills.length > 0 ? (
              <BotField label={t`Skills`}>
                <ul className='-mt-0.5 flex flex-col'>
                  {shared.skills.map((skill, index) => (
                    <PartChoice
                      key={skill.name}
                      title={translate(skillLabel(skill.name))}
                      detail={skillDescription(skill.text)}
                      text={skill.text}
                      isOn={!skillsOff.includes(index)}
                      onChange={(isOn) =>
                        setSkillsOff((off) => (isOn ? off.filter((item) => item !== index) : [...off, index]))
                      }
                    />
                  ))}
                </ul>
              </BotField>
            ) : null}
            {shared.triggers.length > 0 ? (
              <BotField
                label={t`Triggers`}
                hint={
                  <Trans>Without their repositories, project and access. They start off for whoever gets them.</Trans>
                }
              >
                <ul className='-mt-0.5 flex flex-col'>
                  {shared.triggers.map((trigger, index) => (
                    <PartChoice
                      // Triggers can share a name, and this list never changes while the dialog is open.
                      key={index}
                      title={trigger.name}
                      detail={starterWhenLabel(trigger.when)}
                      text={trigger.prompt}
                      isOn={!triggersOff.includes(index)}
                      onChange={(isOn) =>
                        setTriggersOff((off) => (isOn ? off.filter((item) => item !== index) : [...off, index]))
                      }
                    />
                  ))}
                </ul>
              </BotField>
            ) : null}
            <BotField
              label={t`Memory`}
              hint={
                memory.length === 0 ? (
                  <Trans>It has not written anything down yet.</Trans>
                ) : (
                  <Trans>What it learned from you and your projects. Off unless you turn it on.</Trans>
                )
              }
            >
              <div className='flex h-8 items-center'>
                <Switch
                  checked={withMemory}
                  disabled={memory.length === 0}
                  onCheckedChange={setWithMemory}
                  aria-label={t`Memory`}
                />
              </div>
              {withMemory
                ? memory.map((file) => (
                    <div key={file.name} className='flex flex-col gap-1.5'>
                      <span className='font-mono text-[12px] text-fg2'>{file.name}</span>
                      <ReviewText text={file.text} />
                    </div>
                  ))
                : null}
            </BotField>
          </>
        ) : null}
      </DialogBody>
      <DialogActions>
        <Button type='button' variant='secondary' onClick={onClose}>
          <Trans>Cancel</Trans>
        </Button>
        <Button type='button' disabled={shared === null || isWriting} onClick={() => void handleExport()}>
          <Trans>Save file…</Trans>
        </Button>
      </DialogActions>
    </DialogFrame>
  )
}
