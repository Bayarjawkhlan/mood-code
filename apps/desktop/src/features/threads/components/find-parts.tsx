import { useLingui } from '@lingui/react/macro'
import { SourceTag } from '@/features/bots/components/source-tag'
import { sourceTag } from '@/features/bots/utils'
import { snippetParts } from '../find-text'
import type { FindMatch, MessageSender } from '../types'

export const MarkedText = ({ text, words }: { text: string; words: ReadonlyArray<string> }) =>
  snippetParts(text, words).map((part, index) =>
    part.isHit ? (
      <mark key={index} className='rounded-[2px] bg-warn/30 text-foreground'>
        {part.text}
      </mark>
    ) : (
      <span key={index}>{part.text}</span>
    )
  )

export const SenderTag = ({ sender }: { sender: MessageSender }) => {
  const { t } = useLingui()

  const [tag, title] = ((): [string, string] => {
    switch (sender.kind) {
      case 'request':
        return [sourceTag(sender.source), sender.name ?? t`Sent by a bot's request`]
      case 'thread': {
        const { name } = sender
        return [t`Thread`, t`Sent by the thread “${name}”`]
      }
      case 'handoff':
        return [t`Hand-off`, sender.name ?? t`Hand-off sent to the new agent`]
      case 'results':
        return [t`Results`, t`Results sent to the agent`]
      case 'automation':
        return [t`Automation`, t`Sent by the automation`]
      case 'bot':
        return [t`Bot`, t`Sent by the bot`]
    }
  })()
  return (
    <span title={title} className='flex shrink-0'>
      <SourceTag tag={tag} />
    </span>
  )
}

export const usePlaceLabel = () => {
  const { t } = useLingui()

  return ({ place, part }: Pick<FindMatch, 'place' | 'part'>) => {
    if (part === 'sent') return t`What the agent got`
    switch (place.kind) {
      case 'message':
        return t`Message`
      case 'reply':
        return t`Reply`
      case 'tool':
        return place.name
      case 'thinking':
        return t`Thought`
      case 'question':
        return t`Question`
      case 'notice':
        return t`Notice`
      case 'memory':
        return t`Memory`
      case 'handoff':
        return t`Hand-off`
      case 'report':
        return t`Report`
      case 'automation':
        return t`Automation`
      case 'subagent':
        return t`Subagent`
    }
  }
}
