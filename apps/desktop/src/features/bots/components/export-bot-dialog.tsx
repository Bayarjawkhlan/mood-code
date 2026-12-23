import { plural } from '@lingui/core/macro'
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
import { privateNamesOf, privateSpans } from '../private'
import { writePackage } from '../setup'
import { SKILLS_MAX } from '../skills'
import { starterWhenLabel } from '../starter-labels'
import { STARTERS_MAX, isTooLongToShare, sharedTriggers } from '../starters'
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
        const triggers = sharedTriggers(bot.triggers, found.triggers)
        setTriggersOff(
          triggers.flatMap((trigger, index) =>
            isTooLongToShare(trigger.prompt) || index >= STARTERS_MAX ? [index] : []
          )
        )
        setSkillsOff(found.skills.flatMap((_, index) => (index >= SKILLS_MAX ? [index] : [])))
        setShared({ ...found, face: faceOf(bot), triggers })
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

  const skills = shared?.skills.filter((_, index) => !skillsOff.includes(index)) ?? []
  const triggers = shared?.triggers.filter((_, index) => !triggersOff.includes(index)) ?? []

  const handleExport = async () => {
    if (!shared) return
    const { memory, ...rest } = shared
    setIsWriting(true)
    const isWritten = await writePackage(bot, {
      ...rest,
      skills,
      triggers,
      ...(withMemory && memory && { memory })
    })
    setIsWriting(false)
    if (isWritten) onClose()
  }

  const name = bot.name
  const proposed = bot.triggers.flatMap((trigger) => (trigger.proposal ? [trigger.name] : [])).join(', ')
  const memory = (shared?.memory ?? []).filter((file) => file.text.trim() !== '')
  const names = privateNamesOf(bot)
  const marked = [
    shared?.soul ?? '',
    ...skills.map((skill) => skill.text),
    ...triggers.flatMap((trigger) => [trigger.name, trigger.prompt]),
    ...(withMemory ? memory.map((file) => file.text) : [])
  ].reduce((sum, text) => sum + privateSpans(text, names).length, 0)
  return (
    <DialogFrame
      title={t`Export ${name}`}
      description={t`One file anyone with Mood Code can make a bot from.`}
      onClose={onClose}
    >
      <DialogBody>
        <div className='flex items-center gap-4 py-4'>
          <BotAvatar face={faceOf(bot)} size='2xl' />
          <div className='flex flex-col gap-1 text-[12.5px] text-fg2'>
            <p>
              <Trans>
                The soul and all that is switched on goes into the file. Your settings do not: who can ask, access
                levels, projects, the home folder and chats.
              </Trans>
            </p>
            {shared && marked > 0 ? (
              <p className='text-warn'>
                {plural(marked, {
                  one: '# place is marked that looks like a repository, a path on this Mac or a key.',
                  other: '# places are marked that look like a repository, a path on this Mac or a key.'
                })}
              </p>
            ) : null}
            <p>
              <Trans>Not every private name is found, so read the texts, also for channels and people.</Trans>
            </p>
          </div>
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
              <ReviewText text={shared.soul} spans={privateSpans(shared.soul, names)} />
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
                      sharedNames={names}
                      isDisabled={skillsOff.includes(index) && skills.length >= SKILLS_MAX}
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
                  <Trans>
                    The repositories, project and access you set for a trigger stay here. Names written in its
                    instructions go along. Whoever gets the bot finds them off.
                  </Trans>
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
                      sharedNames={names}
                      problem={
                        isTooLongToShare(trigger.prompt)
                          ? t`Its instructions are over 8,000 characters, the most a bot file takes.`
                          : null
                      }
                      isDisabled={
                        isTooLongToShare(trigger.prompt) ||
                        (triggersOff.includes(index) && triggers.length >= STARTERS_MAX)
                      }
                      isOn={!triggersOff.includes(index)}
                      onChange={(isOn) =>
                        setTriggersOff((off) => (isOn ? off.filter((item) => item !== index) : [...off, index]))
                      }
                    />
                  ))}
                </ul>
                {shared.triggers.length > STARTERS_MAX ? (
                  <p className='text-[12px] text-warn'>
                    <Trans>A bot file takes at most {STARTERS_MAX} triggers.</Trans>
                  </p>
                ) : null}
              </BotField>
            ) : null}
            {proposed === '' ? null : (
              <p className='border-t border-line py-3 text-[12.5px] text-muted-foreground'>
                <Trans>Left out because you have not approved it yet: {proposed}</Trans>
              </p>
            )}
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
                      <ReviewText text={file.text} spans={privateSpans(file.text, names)} />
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
