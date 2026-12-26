import type { ReactNode } from 'react'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import type { JobCard } from '@mood-code/protocol'

import { type ShipPlan, closeJob, copyJob, openJobPart, runJobAction, shipJob } from '@/features/jobs/actions'
import type { PlainAction } from '@/features/jobs/answers'
import { ACTION_LABELS } from '@/features/jobs/labels'
import { openThread } from '@/lib/open-thread'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

const IMAGES: Record<PlainAction, NonNullable<MenuAction['image']>> = {
  answer: 'text.bubble',
  pickProject: 'folder',
  start: 'play',
  queue: 'clock',
  when: 'clock',
  unqueue: 'tray',
  goOnWithout: 'arrow.turn.up.right',
  pause: 'pause',
  stop: 'stop',
  handIn: 'tray.and.arrow.up',
  stopForReview: 'eye',
  answerPlan: 'doc.text',
  allowCheck: 'checkmark.shield',
  checkAgain: 'arrow.clockwise',
  takeAsIs: 'hand.thumbsup',
  askChanges: 'pencil.and.outline',
  merge: 'arrow.triangle.merge',
  letAgentMerge: 'wand.and.stars',
  cancelMerge: 'xmark.circle',
  finish: 'checkmark',
  throwAway: 'eraser',
  delete: 'trash'
}

const DESTRUCTIVE: ReadonlySet<PlainAction> = new Set(['throwAway', 'delete'])
const SHIP_PLANS: readonly ShipPlan[] = ['commit', 'push', 'createPr']

type Props = { card: JobCard; children: ReactNode; onScreen?: boolean }

export function JobMenu({ card, children, onScreen = false }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const { main, actions, threadId } = card
  const attributes = { disabled: !connected }

  const item = (action: PlainAction): MenuAction => ({
    id: action,
    title: action === main?.action ? main.label : t(ACTION_LABELS[action]),
    image: IMAGES[action],
    attributes: { ...attributes, ...(DESTRUCTIVE.has(action) && { destructive: true }) }
  })
  const plain = actions.filter((action): action is PlainAction => action !== 'close' && action !== 'ship')
  const first = plain.filter((action) => action === main?.action)
  const rest = plain.filter((action) => action !== main?.action && !DESTRUCTIVE.has(action))
  const last = plain.filter((action) => action !== main?.action && DESTRUCTIVE.has(action))

  const menu: MenuAction[] = [
    ...first.map(item),
    ...rest.map(item),
    ...(actions.includes('ship') && threadId !== null
      ? [
          {
            id: 'ship',
            title: t`Git`,
            image: 'arrow.triangle.branch' as const,
            subactions: [
              { id: 'commit', title: t`Commit…`, image: 'checkmark.circle' as const, attributes },
              { id: 'push', title: t`Push…`, image: 'arrow.up' as const, attributes },
              { id: 'createPr', title: t`Open a pull request…`, image: 'arrow.triangle.pull' as const, attributes }
            ]
          }
        ]
      : []),
    {
      id: 'about',
      title: '',
      displayInline: true,
      subactions: [
        ...(threadId !== null && !onScreen
          ? [{ id: 'thread', title: t`Open its thread`, image: 'text.bubble' as const }]
          : []),
        { id: 'edit', title: t`Edit…`, image: 'pencil', attributes },
        { id: 'copy', title: t`Copy as a new job`, image: 'plus.square.on.square', attributes }
      ]
    },
    ...(actions.includes('close')
      ? [
          {
            id: 'close',
            title: t`Close it`,
            image: 'archivebox' as const,
            subactions: [
              { id: 'anotherWay', title: t`Done another way`, attributes },
              { id: 'notNeeded', title: t`Not needed`, attributes }
            ]
          }
        ]
      : []),
    ...last.map(item)
  ]

  const run = (id: string) => {
    if (id === 'thread' && threadId !== null) return openThread(threadId)
    if (id === 'edit') return openJobPart(card.id, 'edit')
    if (id === 'copy') return void copyJob(card)
    if (id === 'anotherWay' || id === 'notNeeded') return closeJob(card.id, id)
    const plan = SHIP_PLANS.find((candidate) => candidate === id)
    if (plan && threadId !== null) return void shipJob(threadId, plan)
    const action = plain.find((candidate) => candidate === id)
    if (action) runJobAction(card, action)
  }

  return (
    <MenuView
      title={card.title}
      actions={menu}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => run(nativeEvent.event)}
    >
      {children}
    </MenuView>
  )
}
