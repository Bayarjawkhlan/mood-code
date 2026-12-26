import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useCapabilities } from '@/features/models/store'
import { ruleLabel } from '@/features/schedules/labels'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { ipc } from '@/lib/ipc'
import type { ApprovalDecision, ApprovalKind, RuleKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  FilePenIcon,
  MessageCircleQuestionMarkIcon,
  ShieldQuestionIcon,
  SquareIcon,
  TerminalSquareIcon,
  WrenchIcon
} from 'lucide-react'
import { digitOf, isStrayAnswer, sendsReason } from '../approval-keys'
import {
  answerOf,
  answersOf,
  canMoveOn,
  currentEntry,
  goTo,
  isComplete,
  isLast,
  pickOption,
  setOwnText,
  startDraft
} from '../questions'
import { usePendingApprovals, usePendingQuestions, useQuestionDrafts } from '../store'
import type { PendingApproval, PendingQuestion } from '../types'
import { allowAlways, answerApproval, answerQuestion, useThreadField } from '../utils'

type RequestPanelProps = { threadId: string; isRunning: boolean; onStop: () => void }

export const RequestPanel = ({ threadId, isRunning, onStop }: RequestPanelProps) => {
  const { t } = useLingui()

  const questions = usePendingQuestions(threadId)
  const approvals = usePendingApprovals(threadId)
  const agent = useThreadField(threadId, 'agent')
  const isAutomationRun = useThreadField(threadId, 'schedule')?.role === 'run'
  // In a bot's chat "for this thread" would last into turns that others ask for, so it has the bot's own rules instead.
  const isBotChat = useThreadField(threadId, 'bot')?.role === 'chat'
  const canAllowForThread = useCapabilities(agent)?.allowForSession === true && !isBotChat

  const [question] = questions
  const [approval] = approvals
  const tool = approval?.tool ?? ''
  const announcement = question ? t`The agent has a question` : approval ? t`${tool} needs approval` : ''
  return (
    <>
      {question ? (
        <QuestionsPanel
          key={question.requestId}
          threadId={threadId}
          pending={question}
          isRunning={isRunning}
          onStop={onStop}
        />
      ) : approval ? (
        <ApprovalPanel
          key={approval.requestId}
          threadId={threadId}
          approval={approval}
          total={approvals.length}
          canAllowForThread={canAllowForThread}
          rulesFor={isBotChat ? 'bot' : isAutomationRun ? 'automation' : null}
          isRunning={isRunning}
          onStop={onStop}
        />
      ) : null}
      {/* Always mounted: a live region inserted together with its text is not announced. */}
      <div aria-live='assertive' className='sr-only'>
        {announcement}
      </div>
    </>
  )
}

// The composer this panel replaces is hidden by then, so a field the user typed in there does not count.
const isTyping = (element: Element | null) =>
  element instanceof HTMLElement &&
  element.checkVisibility() &&
  (element.isContentEditable || element.matches('input, textarea, select, iframe'))

const isSubmitCombo = (event: KeyboardEvent) => event.key === 'Enter' && (event.metaKey || event.ctrlKey)

const isAtStart = (field: HTMLTextAreaElement) => field.selectionStart === 0 && field.selectionEnd === 0

// Moves focus through the option buttons; returns false when the move leaves the list at either end.
const moveFocus = (buttons: Array<HTMLButtonElement | null>, from: number, step: 1 | -1) => {
  const target = buttons[from + step]
  if (!target) return false
  target.focus()
  return true
}

type QuestionsPanelProps = { threadId: string; pending: PendingQuestion; isRunning: boolean; onStop: () => void }

const QuestionsPanel = ({ threadId, pending, isRunning, onStop }: QuestionsPanelProps) => {
  const { t } = useLingui()

  const saved = useQuestionDrafts((state) => state.byRequest[pending.requestId])
  const saveDraft = useQuestionDrafts((state) => state.save)

  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const textRef = useRef<HTMLTextAreaElement>(null)
  const [isSending, setIsSending] = useState(false)

  const initial = useMemo(() => startDraft(pending.questions.length), [pending.questions.length])
  const draft = saved ?? initial
  const question = pending.questions[draft.index]
  const entry = currentEntry(draft)
  const pickedRef = useRef(entry.picked)

  useLayoutEffect(() => {
    pickedRef.current = entry.picked
  })

  // Only a change of question moves focus, and never out of a field the user is typing in elsewhere.
  useEffect(() => {
    const active = document.activeElement
    const inPanel = active instanceof Element && active.closest('[data-request-panel]') !== null
    if (!inPanel && isTyping(active)) return
    const target = optionRefs.current[pickedRef.current[0] ?? 0] ?? textRef.current
    target?.focus({ preventScroll: true })
  }, [draft.index])

  const update = (next: typeof draft) => saveDraft(pending.requestId, next)

  const handleSubmit = () => {
    const answers = answersOf(draft, pending.questions)
    if (!answers || isSending) return
    setIsSending(true)
    void answerQuestion(threadId, pending.requestId, answers)
  }

  const handleNext = () => {
    if (isLast(draft)) handleSubmit()
    else update(goTo(draft, draft.index + 1))
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isSubmitCombo(event)) {
      event.preventDefault()
      if (isComplete(draft, pending.questions)) handleSubmit()
      else if (canMoveOn(draft, pending.questions)) handleNext()
      return
    }
    const field = textRef.current
    if (event.target === field && field) {
      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
        event.preventDefault()
        if (canMoveOn(draft, pending.questions)) handleNext()
      } else if (event.key === 'ArrowUp' && isAtStart(field)) {
        if (moveFocus(optionRefs.current, question?.options.length ?? 0, -1)) event.preventDefault()
      }
      return
    }
    const digit = digitOf(event)
    if (digit !== null) {
      event.preventDefault()
      update(pickOption(draft, pending.questions, digit))
      return
    }
    const focused = optionRefs.current.findIndex((button) => button === event.target)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!moveFocus(optionRefs.current, focused, 1)) field?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (!moveFocus(optionRefs.current, focused, -1) && draft.index > 0) update(goTo(draft, draft.index - 1))
    }
  }

  if (!question) return null

  const position = `${draft.index + 1}/${pending.questions.length}`
  const last = isLast(draft)
  const complete = isComplete(draft, pending.questions)
  return (
    <PanelFrame
      title={<Trans>Questions</Trans>}
      icon={MessageCircleQuestionMarkIcon}
      position={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant='ghost'
              size='xs'
              aria-label={t`Question ${position}`}
              className='text-muted-foreground tabular-nums'
            >
              {position}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='start' className='max-w-80' onCloseAutoFocus={(event) => event.preventDefault()}>
            {pending.questions.map((item, index) => {
              const answer = answerOf(item, draft.entries[index])
              return (
                <DropdownMenuItem
                  key={index}
                  onSelect={() => update(goTo(draft, index))}
                  className='flex flex-col items-start gap-0'
                >
                  <span className='font-medium'>{item.header || item.question}</span>
                  <span className='w-full truncate text-xs text-muted-foreground'>
                    {answer ?? <Trans>Not answered yet</Trans>}
                  </span>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      }
      onKeyDown={handleKeyDown}
    >
      <p className='px-3 text-sm font-medium select-text'>{question.question}</p>
      <OptionList
        refs={optionRefs}
        multiSelect={question.multiSelect}
        label={question.question}
        options={question.options.map((option, index) => ({
          label: option.label,
          description: option.description,
          selected: entry.picked.includes(index)
        }))}
        disabled={isSending}
        onPick={(index) => update(pickOption(draft, pending.questions, index))}
      />
      <OwnText
        textRef={textRef}
        value={entry.text}
        placeholder={t`Type your own answer, or leave this blank to use the selected option`}
        disabled={isSending}
        onChange={(text) => update(setOwnText(draft, text))}
      />
      <PanelFooter isRunning={isRunning} onStop={onStop}>
        {draft.index > 0 ? (
          <Button variant='ghost' size='sm' disabled={isSending} onClick={() => update(goTo(draft, draft.index - 1))}>
            <ArrowLeftIcon />
            <Trans>Back</Trans>
          </Button>
        ) : null}
        {last ? (
          <Button size='sm' disabled={!complete || isSending} onClick={handleSubmit}>
            <Trans>Submit</Trans>
          </Button>
        ) : (
          <Button size='sm' variant='secondary' disabled={isSending} onClick={handleNext}>
            <Trans>Next</Trans>
          </Button>
        )}
      </PanelFooter>
    </PanelFrame>
  )
}

const APPROVAL_ICONS: Record<ApprovalKind, typeof WrenchIcon> = {
  command: TerminalSquareIcon,
  fileChange: FilePenIcon,
  tool: WrenchIcon
}

const diffLineClass = (line: string) => {
  if (line.startsWith('+')) return 'text-diff-added'
  if (line.startsWith('-')) return 'text-diff-deleted'
  return undefined
}

type ApprovalOption = { decision: ApprovalDecision; rule: RuleKind | null; label: string; description: string }

type ApprovalPanelProps = {
  threadId: string
  approval: PendingApproval
  total: number
  canAllowForThread: boolean
  // Whose always-allow rules an answer can add to.
  rulesFor: 'bot' | 'automation' | null
  isRunning: boolean
  onStop: () => void
}

const ApprovalPanel = ({
  threadId,
  approval,
  total,
  canAllowForThread,
  rulesFor,
  isRunning,
  onStop
}: ApprovalPanelProps) => {
  const { t } = useLingui()

  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const textRef = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [answering, setAnswering] = useState<number | null>(null)
  const [rules, setRules] = useState<Array<RuleKind>>([])
  const shownAt = useRef(Number.POSITIVE_INFINITY)

  useEffect(() => {
    shownAt.current = performance.now()
    const active = document.activeElement
    const inPanel = active instanceof Element && active.closest('[data-request-panel]') !== null
    if (inPanel || !isTyping(active)) optionRefs.current[0]?.focus({ preventScroll: true })
  }, [])

  const { requestId } = approval
  useEffect(() => {
    if (rulesFor === null) return
    let cancelled = false
    ipc
      .automationRuleOffers(threadId, requestId)
      .then((offers) => {
        if (!cancelled) setRules(offers)
      })
      .catch((error: unknown) => console.error('Could not read what may always be allowed', error))
    return () => {
      cancelled = true
    }
  }, [rulesFor, threadId, requestId])

  const isAnswering = answering !== null
  const plain = { rule: null, description: '' }
  // The rules arrive a moment later, so they go last: a number key must not change its meaning.
  const options: Array<ApprovalOption> = [
    { ...plain, decision: 'once', label: t`Allow once` },
    ...(canAllowForThread ? [{ ...plain, decision: 'session' as const, label: t`Allow for this thread` }] : []),
    { ...plain, decision: 'deny', label: t`Deny` },
    ...rules.map((rule) => ({
      decision: 'once' as const,
      rule,
      label: rulesFor === 'bot' ? t`Always allow for this bot` : t`Always allow in this automation`,
      description: ruleLabel(rule)
    }))
  ]

  // The panel stays disabled after a successful answer: it leaves once the CLI reports the request resolved, and a
  // failed answer removes it at once.
  const handleAnswer = async (index: number) => {
    const option = options[index]
    if (isAnswering || !option) return
    setAnswering(index)
    if (option.rule) {
      if (!(await allowAlways(threadId, requestId, option.rule))) setAnswering(null)
      return
    }
    const typed = option.decision === 'deny' ? reason.trim() : ''
    void answerApproval(threadId, requestId, option.decision, typed || null)
  }

  const handleDeny = () => void handleAnswer(options.findIndex((option) => option.decision === 'deny'))

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const field = textRef.current
    const isInReason = event.target === field
    if (!event.nativeEvent.isComposing && isStrayAnswer(event, isInReason, performance.now() - shownAt.current)) {
      event.preventDefault()
      return
    }
    if (isInReason && field) {
      if (sendsReason(event) && !event.nativeEvent.isComposing) {
        event.preventDefault()
        if (reason.trim()) handleDeny()
      } else if (event.key === 'ArrowUp' && isAtStart(field)) {
        if (moveFocus(optionRefs.current, options.length, -1)) event.preventDefault()
      }
      return
    }
    const digit = digitOf(event)
    if (digit !== null && options[digit]) {
      event.preventDefault()
      void handleAnswer(digit)
      return
    }
    const focused = optionRefs.current.findIndex((button) => button === event.target)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (!moveFocus(optionRefs.current, focused, 1)) field?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveFocus(optionRefs.current, focused, -1)
    }
  }

  const Icon = APPROVAL_ICONS[approval.kind]
  const lines = approval.detail.split('\n')
  const tool = approval.tool
  return (
    <PanelFrame
      title={<Trans>Approvals</Trans>}
      icon={ShieldQuestionIcon}
      position={<span className='px-2 text-xs text-muted-foreground tabular-nums'>{`1/${total}`}</span>}
      onKeyDown={handleKeyDown}
    >
      <div className='flex items-center gap-2 px-3'>
        <span className='text-sm font-medium'>
          <Trans>Allow {tool}?</Trans>
        </span>
        <Icon className='ml-auto size-3.5 shrink-0 text-muted-foreground' />
      </div>
      {approval.detail ? (
        <pre className='mx-3 max-h-48 overflow-auto rounded-md border bg-muted/40 px-2 py-1.5 font-mono text-[11px] whitespace-pre-wrap select-text'>
          {approval.kind === 'command'
            ? approval.detail
            : lines.map((line, index) => (
                <span key={index} className={cn('block min-h-lh', index === 0 ? 'font-medium' : diffLineClass(line))}>
                  {line}
                </span>
              ))}
        </pre>
      ) : null}
      <OptionList
        refs={optionRefs}
        multiSelect={false}
        label={t`${tool} needs approval`}
        options={options.map(({ label, description }, index) => ({
          label,
          description,
          selected: answering === index
        }))}
        disabled={isAnswering}
        onPick={(index) => void handleAnswer(index)}
      />
      <OwnText
        textRef={textRef}
        value={reason}
        placeholder={t`Type a reason to deny, or pick an option above`}
        disabled={isAnswering}
        onChange={setReason}
      />
      <PanelFooter isRunning={isRunning} onStop={onStop}>
        <Button size='sm' variant='secondary' disabled={!reason.trim() || isAnswering} onClick={handleDeny}>
          <Trans>Deny with reason</Trans>
        </Button>
      </PanelFooter>
    </PanelFrame>
  )
}

type PanelFrameProps = {
  title: ReactNode
  icon: typeof WrenchIcon
  position: ReactNode
  children: ReactNode
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
}

const PanelFrame = ({ title, icon: Icon, position, children, onKeyDown }: PanelFrameProps) => (
  <div
    data-request-panel=''
    role='group'
    onKeyDown={onKeyDown}
    className='flex flex-col gap-2.5 rounded-2xl border bg-card pt-2 shadow-sm transition-colors focus-within:border-muted-foreground/35'
  >
    <div className='flex items-center gap-1.5 px-3'>
      <Icon className='size-3.5 shrink-0 text-muted-foreground' />
      <span className='text-xs font-medium'>{title}</span>
      {position}
    </div>
    {children}
  </div>
)

type OptionView = { label: string; description: string; selected: boolean }

type OptionListProps = {
  refs: RefObject<Array<HTMLButtonElement | null>>
  multiSelect: boolean
  label: string
  options: Array<OptionView>
  disabled: boolean
  onPick: (index: number) => void
}

const OptionList = ({ refs, multiSelect, label, options, disabled, onPick }: OptionListProps) => (
  <div role={multiSelect ? 'group' : 'radiogroup'} aria-label={label} className='flex flex-col gap-0.5 px-1.5'>
    {options.map((option, index) => (
      <button
        key={index}
        ref={(button) => {
          refs.current[index] = button
        }}
        type='button'
        role={multiSelect ? 'checkbox' : 'radio'}
        aria-checked={option.selected}
        disabled={disabled}
        onClick={() => onPick(index)}
        className={cn(
          'flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-60',
          option.selected && 'bg-accent'
        )}
      >
        <span
          aria-hidden
          className={cn(
            'mt-px flex size-5 shrink-0 items-center justify-center border text-[11px] font-medium tabular-nums',
            multiSelect ? 'rounded-[3px]' : 'rounded-full',
            option.selected
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border text-muted-foreground'
          )}
        >
          {option.selected && multiSelect ? <CheckIcon className='size-3' /> : index + 1}
        </span>
        <span className='flex min-w-0 flex-col'>
          <span className='font-medium'>{option.label}</span>
          {option.description ? <span className='text-xs text-muted-foreground'>{option.description}</span> : null}
        </span>
      </button>
    ))}
  </div>
)

type OwnTextProps = {
  textRef: RefObject<HTMLTextAreaElement | null>
  value: string
  placeholder: string
  disabled: boolean
  onChange: (text: string) => void
}

const OwnText = ({ textRef, value, placeholder, disabled, onChange }: OwnTextProps) => (
  <textarea
    ref={textRef}
    rows={1}
    value={value}
    placeholder={placeholder}
    aria-label={placeholder}
    disabled={disabled}
    onChange={(event) => onChange(event.target.value)}
    className='field-sizing-content max-h-40 min-h-9 resize-none border-t bg-transparent px-4 pt-2.5 pb-1 text-sm outline-none placeholder:text-muted-foreground'
  />
)

type PanelFooterProps = { isRunning: boolean; children: ReactNode; onStop: () => void }

const PanelFooter = ({ isRunning, children, onStop }: PanelFooterProps) => {
  const { t } = useLingui()

  return (
    <div className='flex items-center justify-end gap-1.5 px-2 pb-2'>
      {children}
      {isRunning ? (
        <IconTooltip label={t`Stop`} command='thread.stop' side='top'>
          <Button
            type='button'
            variant='secondary'
            size='icon-sm'
            aria-label={t`Stop`}
            onClick={onStop}
            className='rounded-sm'
          >
            <SquareIcon className='size-3 fill-current' />
          </Button>
        </IconTooltip>
      ) : null}
    </div>
  )
}
