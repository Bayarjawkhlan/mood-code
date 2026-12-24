import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AccessPicker } from '@/features/composer/components/access-picker'
import { ModelPicker } from '@/features/models/components/model-picker'
import { providerLabel } from '@/features/models/utils'
import { choiceProvider, newThreadChoice } from '@/features/threads/utils'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { useDateFormat } from '@/lib/dates'
import { translate as translateNow, useTranslate } from '@/lib/i18n'
import type { Access, BotContents, Face } from '@/lib/ipc'
import { connectorState } from '../connectors'
import {
  DEFAULT_OTHERS_ACCESS,
  DEFAULT_OWNER_ACCESS,
  HANDLE_MAX_CHARS,
  IDENTITY_MAX_CHARS,
  NAME_MAX_CHARS,
  NEW_LOOK_AROUND
} from '../constants'
import { faceFromName } from '../faces'
import { freeHandle, isHandle } from '../handles'
import { createAndGreet, useConnectorFacts } from '../setup'
import { soulText } from '../soul'
import { starterWhenLabel } from '../starter-labels'
import { useBots } from '../store'
import { BOT_TEMPLATES, freeBotName } from '../templates'
import { CONNECTORS } from '../templates/constants'
import { skillDescription, skillLabel, templateSkill } from '../templates/skills'
import type { BotTemplate, CreateSource } from '../types'
import { openBot } from '../utils'
import { defaultHomeFolder } from '../views'
import { BotField, BotProjects } from './bot-fields'
import { DialogActions, DialogBody, DialogFrame } from './dialog-frame'
import { FacePicker } from './face-picker'
import { PartChoice } from './part-choice'
import { ReviewText } from './review-text'

type Start = {
  template: BotTemplate | null
  name: string
  face: Face | null
  contents: BotContents
}

const EMPTY: BotContents = { soul: '', skills: [], triggers: [], memory: [] }

const startOf = (source: CreateSource): Start => {
  const taken = useBots.getState().bots.map((bot) => bot.name)
  if (source.kind === 'package') {
    const { name, face, soul, skills, triggers, memory = [] } = source.found.package
    return { template: null, name, face, contents: { soul, skills, triggers, memory } }
  }
  const at = source.kind === 'template' ? BOT_TEMPLATES.findIndex((item) => item.id === source.templateId) : -1
  const template = BOT_TEMPLATES[at]
  if (!template) {
    const name = source.kind === 'blank' ? source.name.slice(0, NAME_MAX_CHARS).trim() : ''
    return { template: null, name: name || freeBotName(taken, taken.length), face: null, contents: EMPTY }
  }
  return {
    template,
    name: freeBotName(taken, at),
    face: template.face,
    contents: {
      ...EMPTY,
      skills: template.skills.map(templateSkill),
      triggers: template.triggers.map((trigger) => ({ ...trigger, name: translateNow(trigger.name) }))
    }
  }
}

type CreateBotDialogProps = { source: CreateSource; onClose: () => void }

export const CreateBotDialog = ({ source, onClose }: CreateBotDialogProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const navigate = useNavigate()
  useDateFormat()

  const projects = useWorkspace((state) => state.projects)
  const bots = useBots((state) => state.bots)
  const setDialog = useBots((state) => state.setDialog)

  const [start] = useState(() => startOf(source))
  const { template, contents } = start
  const [name, setName] = useState(start.name)
  const [ownHandle, setOwnHandle] = useState<string | null>(null)
  const [face, setFace] = useState(start.face)
  const [purpose, setPurpose] = useState(() => (template ? translate(template.purpose) : ''))
  const [watches, setWatches] = useState(() => (template ? translate(template.watches) : ''))
  const [does, setDoes] = useState(() => (template ? translate(template.does) : ''))
  const [reports, setReports] = useState(() => (template ? translate(template.reports) : ''))
  const [skillsOff, setSkillsOff] = useState<ReadonlyArray<number>>([])
  const [triggersOff, setTriggersOff] = useState<ReadonlyArray<number>>([])
  const [withMemory, setWithMemory] = useState(contents.memory.length > 0)
  const [choice, setChoice] = useState(newThreadChoice)
  const [projectIds, setProjectIds] = useState<Array<string>>([])
  const [accessOwner, setAccessOwner] = useState<Access>(DEFAULT_OWNER_ACCESS)
  const [accessOthers, setAccessOthers] = useState<Access>(DEFAULT_OTHERS_ACCESS)
  const [isLooking, setIsLooking] = useState(NEW_LOOK_AROUND.enabled)
  const [isCreating, setIsCreating] = useState(false)

  const agent = choiceProvider(choice)
  const facts = useConnectorFacts(agent)

  const isPackage = source.kind === 'package'
  const shownFace = face ?? faceFromName(name)
  const taken = bots.map((bot) => bot.handle)
  const handle = ownHandle ?? freeHandle(name, taken)
  const handleOwner = bots.find((bot) => bot.handle === handle)?.name
  const handleProblem =
    handleOwner === undefined
      ? isHandle(handle)
        ? null
        : t`Use the letters a to z, digits and single dashes between them.`
      : t`${handleOwner} has it already.`

  const handleBack = () =>
    setDialog(
      source.kind === 'package' ? { kind: 'review', found: source.found, from: source.from } : { kind: 'gallery' }
    )

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (name.trim() === '' || handleProblem !== null || isCreating) return
    setIsCreating(true)
    const bot = await createAndGreet(
      {
        name: name.trim(),
        handle,
        instanceId: choice.instanceId,
        model: choice.model,
        homeFolder: defaultHomeFolder(handle),
        projects: localProjects(projects)
          .filter((project) => projectIds.includes(project.id))
          .map((project) => ({ id: project.id, name: project.name, path: project.path })),
        accessOwner,
        accessOthersMax: accessOthers,
        face: shownFace,
        lookAround: { ...NEW_LOOK_AROUND, enabled: isLooking },
        notify: 'all',
        commitsWork: true
      },
      {
        soul: isPackage
          ? contents.soul
          : soulText({ name, purpose, watches, does, reports, rules: template?.rules ?? [] }),
        skills: contents.skills.filter((_, index) => !skillsOff.includes(index)),
        triggers: contents.triggers.filter((_, index) => !triggersOff.includes(index)),
        memory: withMemory ? contents.memory : []
      },
      template?.kickoff ?? null
    )
    setIsCreating(false)
    if (!bot) return
    onClose()
    openBot(bot.id, navigate, source.kind === 'blank' ? 'home' : 'chat')
  }

  const missing = (template?.connectors ?? [])
    .filter((connector) => connectorState(connector, facts) === 'missing')
    .map((connector) => CONNECTORS.find((item) => item.id === connector)?.label ?? connector)
    .join(', ')
  const agentName = providerLabel(agent)
  const templateName = template ? translate(template.name) : ''
  return (
    <DialogFrame
      title={template ? t`New bot from ${templateName}` : t`New bot`}
      description={t`Nothing is saved until you create it.`}
      onBack={handleBack}
      onClose={onClose}
    >
      <form onSubmit={(event) => void handleSubmit(event)} className='flex min-h-0 flex-1 flex-col'>
        <DialogBody>
          <div className='flex items-start gap-4 py-4'>
            <FacePicker value={shownFace} onChange={setFace} />
            <div className='flex min-w-0 flex-1 flex-col gap-1.5'>
              <label htmlFor='bot-name' className='text-[13px] text-fg2'>
                <Trans>Name</Trans>
              </label>
              <Input
                id='bot-name'
                autoFocus
                value={name}
                maxLength={NAME_MAX_CHARS}
                onChange={(event) => setName(event.target.value)}
                spellCheck={false}
                autoComplete='off'
                className='h-8 max-w-72 md:text-[13px]'
              />
              <div className='flex items-center gap-1.5 text-[12px] text-muted-foreground'>
                <label htmlFor='bot-handle'>
                  <Trans>People mention it as</Trans>
                </label>
                <span className='flex h-7 items-center input-field pl-2 font-mono'>
                  @
                  <input
                    id='bot-handle'
                    value={handle}
                    maxLength={HANDLE_MAX_CHARS}
                    onChange={(event) => setOwnHandle(event.target.value.toLowerCase())}
                    aria-invalid={handleProblem !== null}
                    aria-describedby='bot-handle-problem'
                    spellCheck={false}
                    autoComplete='off'
                    className='h-full w-44 bg-transparent pr-2 text-foreground outline-none'
                  />
                </span>
              </div>
              <p id='bot-handle-problem' role='status' className='text-[12px] text-warn empty:hidden'>
                {handleProblem}
              </p>
            </div>
          </div>
          {isPackage ? (
            <BotField label={t`Soul`} hint={<Trans>As you reviewed it. You can edit it after creating the bot.</Trans>}>
              <ReviewText text={contents.soul} className='max-h-60 overflow-y-auto' />
            </BotField>
          ) : (
            <>
              <BotField label={t`Who it is and what it does`} htmlFor='bot-purpose'>
                <Textarea
                  id='bot-purpose'
                  value={purpose}
                  maxLength={IDENTITY_MAX_CHARS}
                  onChange={(event) => setPurpose(event.target.value)}
                  placeholder={t`Looks after the release of our desktop app and tells me what is still missing.`}
                  className='min-h-20 md:text-[13px]'
                />
              </BotField>
              <BotField label={t`Watches`} htmlFor='bot-watches'>
                <Textarea
                  id='bot-watches'
                  value={watches}
                  maxLength={IDENTITY_MAX_CHARS}
                  onChange={(event) => setWatches(event.target.value)}
                  className='min-h-9 md:text-[13px]'
                />
              </BotField>
              <BotField label={t`Does`} htmlFor='bot-does'>
                <Textarea
                  id='bot-does'
                  value={does}
                  maxLength={IDENTITY_MAX_CHARS}
                  onChange={(event) => setDoes(event.target.value)}
                  className='min-h-9 md:text-[13px]'
                />
              </BotField>
              <BotField
                label={t`Reports`}
                htmlFor='bot-reports'
                hint={<Trans>This becomes its SOUL.md, which you can edit any time.</Trans>}
              >
                <Textarea
                  id='bot-reports'
                  value={reports}
                  maxLength={IDENTITY_MAX_CHARS}
                  onChange={(event) => setReports(event.target.value)}
                  className='min-h-9 md:text-[13px]'
                />
              </BotField>
            </>
          )}
          {contents.skills.length > 0 ? (
            <BotField label={t`Skills`}>
              <ul className='-mt-0.5 flex flex-col'>
                {contents.skills.map((skill, index) => (
                  <PartChoice
                    key={skill.name}
                    // A stranger's skill keeps its own name, so it cannot pass as one of ours.
                    title={isPackage ? skill.name : translate(skillLabel(skill.name))}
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
          {contents.triggers.length > 0 ? (
            <BotField
              label={t`Triggers`}
              hint={<Trans>They start off. You turn one on from the bot’s home, or agree to it in its chat.</Trans>}
            >
              <ul className='-mt-0.5 flex flex-col'>
                {contents.triggers.map((trigger, index) => (
                  <PartChoice
                    // Two triggers of a stranger's file can share a name, and the list never changes.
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
          {contents.memory.length > 0 ? (
            <BotField label={t`Memory`} hint={<Trans>What the bot you got this from had written down.</Trans>}>
              <div className='flex h-8 items-center'>
                <Switch checked={withMemory} onCheckedChange={setWithMemory} aria-label={t`Memory`} />
              </div>
            </BotField>
          ) : null}
          <BotField
            label={t`Agent`}
            hint={
              missing === '' ? undefined : (
                <span className='text-warn'>
                  <Trans>
                    {agentName} on this Mac has no connection to {missing} yet. You can create the bot and add it later.
                  </Trans>
                </span>
              )
            }
          >
            <div className='flex w-fit max-w-full items-center rounded-[3px] border border-line px-1 py-0.5'>
              <ModelPicker value={choice} onChange={(next) => setChoice(next)} />
            </div>
          </BotField>
          <BotField
            label={t`Projects`}
            hint={<Trans>Workers change code only in these, each in its own worktree.</Trans>}
          >
            <BotProjects ids={projectIds} onChange={setProjectIds} />
          </BotField>
          <BotField label={t`Your access`} hint={<Trans>When you ask in chat.</Trans>}>
            <div className='w-fit rounded-[3px] border border-line'>
              <AccessPicker value={accessOwner} onChange={setAccessOwner} />
            </div>
          </BotField>
          <BotField
            label={t`Others’ access`}
            hint={<Trans>The most anyone else gets once others can ask. Supervised asks you before commands.</Trans>}
          >
            <div className='w-fit rounded-[3px] border border-line'>
              <AccessPicker value={accessOthers} onChange={setAccessOthers} />
            </div>
          </BotField>
          <BotField
            label={t`Look around`}
            hint={
              <Trans>
                Now and then the bot checks on its own what is worth telling you. When and what is in its settings.
              </Trans>
            }
          >
            <div className='flex h-8 items-center'>
              <Switch checked={isLooking} onCheckedChange={setIsLooking} aria-label={t`Look around`} />
            </div>
          </BotField>
        </DialogBody>
        <DialogActions>
          <Button type='button' variant='secondary' onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type='submit' disabled={isCreating || name.trim() === '' || handleProblem !== null}>
            <Trans>Create bot</Trans>
          </Button>
        </DialogActions>
      </form>
    </DialogFrame>
  )
}
