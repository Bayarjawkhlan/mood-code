import { useCallback, useEffect, useState } from 'react'

import { ScrollView, View } from 'react-native'

import { DateTimePicker } from '@expo/ui/community/datetime-picker'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { type JobWhenView, MAX_JOB_WAITS_FOR } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { router, useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GroupCard } from '@/components/grouped'
import { NativeSwitch } from '@/components/native-controls'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { queueJob } from '@/features/jobs/actions'
import { COLUMN_LABELS } from '@/features/jobs/labels'
import { CancelHeader, Choice, Label } from '@/features/jobs/sheet'
import { nextHour, whenText } from '@/features/jobs/times'
import { type WhenForm, jobWhen, usualWhen } from '@/features/jobs/when'
import { useBusy } from '@/lib/use-busy'
import { useNow } from '@/lib/use-now'
import { useConnection } from '@/stores/connection'
import { useJobCard, useJobs } from '@/stores/jobs'
import { useTheme } from '@/theme/use-theme'

const YEAR_MS = 365 * 24 * 60 * 60_000
const MAX_LISTED = 60

function Others({ jobId, picked, onChange }: { jobId: string; picked: string[]; onChange: (ids: string[]) => void }) {
  const { t } = useLingui()
  const cards = useJobs((state) => state.cards)
  const ownProject = useJobCard(jobId)?.projectId
  const others = Object.values(cards)
    .filter((card) => card.id !== jobId && (card.group !== 'finished' || picked.includes(card.id)))
    .sort((a, b) => Number(b.projectId === ownProject) - Number(a.projectId === ownProject))
    .slice(0, MAX_LISTED)
  if (others.length === 0)
    return (
      <Txt variant='meta' tone='secondary' style={{ paddingHorizontal: 23 }}>
        {t`There is no other job to wait for.`}
      </Txt>
    )
  const toggle = (id: string) => {
    if (picked.includes(id)) onChange(picked.filter((one) => one !== id))
    else if (picked.length < MAX_JOB_WAITS_FOR) onChange([...picked, id])
  }
  return (
    <GroupCard>
      {others.map((card, index) => (
        <Choice
          key={card.id}
          multiple
          title={card.title}
          detail={t(COLUMN_LABELS[card.column])}
          selected={picked.includes(card.id)}
          separator={index < others.length - 1}
          onPress={() => toggle(card.id)}
        />
      ))}
    </GroupCard>
  )
}

export default function JobWhenSheet() {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const insets = useSafeAreaInsets()
  const now = useNow(30_000)
  const { jobId } = useLocalSearchParams<{ jobId: string }>()
  const card = useJobCard(jobId)
  const connected = useConnection((state) => state.status.kind === 'connected')
  const [view, setView] = useState<JobWhenView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState<WhenForm | null>(null)
  const [runsOnAuto, setRunsOnAuto] = useState(false)
  const [busy, run] = useBusy()

  const load = useCallback(
    () =>
      request({ type: 'getJobWhen', jobId })
        .then(({ when }) => {
          setView(when)
          setForm(usualWhen(when, nextHour(Date.now())))
        })
        .catch((failure: unknown) => setError(errorMessage(failure))),
    [jobId]
  )

  useEffect(() => {
    void load()
  }, [load])

  const retry = () => {
    setError(null)
    void load()
  }

  if (!view || !form)
    return (
      <View style={{ flex: 1 }}>
        <CancelHeader title={t`When to start`} />
        {error === null ? (
          <StateView loading message={t`Looking for room…`} />
        ) : (
          <StateView
            title={t`Could not load the choices`}
            message={error}
            action={{ label: t`Try again`, onPress: retry }}
          />
        )}
      </View>
    )

  const { waves, evening, morning } = view
  const change = (patch: Partial<WhenForm>) => {
    void Haptics.selectionAsync()
    setForm({ ...form, ...patch })
  }
  const when = jobWhen(form)
  const isPast = form.how === 'at' && form.at <= now
  const queue = async () => {
    if (when && (await queueJob(jobId, when, runsOnAuto))) router.back()
  }
  const times = [
    { at: evening, label: whenText(t, evening, now) },
    { at: morning, label: whenText(t, morning, now) }
  ]

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <CancelHeader title={t`When to start`} />
      {card ? (
        <Txt variant='meta' tone='secondary' numberOfLines={2} style={{ paddingHorizontal: 23, paddingBottom: 14 }}>
          {card.title}
        </Txt>
      ) : null}
      <GroupCard>
        <Choice
          title={t`As soon as there is room`}
          detail={t`In its turn, wave ${view.wave}`}
          selected={form.how === 'room'}
          separator
          onPress={() => change({ how: 'room' })}
        />
        <Choice
          title={t`In a wave`}
          detail={
            view.wavesNeedMerge
              ? t`A wave starts when the one before it is merged or closed.`
              : t`A wave starts when the one before it is done.`
          }
          selected={form.how === 'wave'}
          separator
          onPress={() => change({ how: 'wave' })}
        />
        <Choice
          title={t`After certain jobs`}
          detail={t`It waits until each of them is done.`}
          selected={form.how === 'after'}
          separator
          onPress={() => change({ how: 'after' })}
        />
        <Choice
          title={t`At a time`}
          detail={t`The computer has to be on and awake then.`}
          selected={form.how === 'at'}
          onPress={() => change({ how: 'at' })}
        />
      </GroupCard>

      {form.how === 'wave' ? (
        <>
          <Label>{t`Which wave`}</Label>
          <GroupCard>
            {waves.map(({ wave, jobs, ahead, new: isNew }, index) => (
              <Choice
                key={wave}
                title={isNew ? t`New wave ${wave}` : t`Wave ${wave}`}
                detail={[
                  isNew ? null : t`${plural(jobs, { one: '# job in it', other: '# jobs in it' })}`,
                  ahead > 0 ? t`${plural(ahead, { one: 'waits for # job', other: 'waits for # jobs' })}` : null
                ]
                  .filter((part) => part !== null)
                  .join(' · ')}
                selected={form.wave === wave}
                separator={index < waves.length - 1}
                onPress={() => change({ wave })}
              />
            ))}
          </GroupCard>
        </>
      ) : null}

      {form.how === 'after' ? (
        <>
          <Label>{t`After these jobs`}</Label>
          <Others jobId={jobId} picked={form.after} onChange={(after) => change({ after })} />
        </>
      ) : null}

      {form.how === 'at' ? (
        <>
          <Label>{t`Start time`}</Label>
          <GroupCard>
            {times.map(({ at, label }) => (
              <Choice key={at} title={label} selected={form.at === at} separator onPress={() => change({ at })} />
            ))}
            <View
              style={{
                minHeight: 56,
                paddingHorizontal: 14,
                paddingVertical: 8,
                flexDirection: 'row',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <Txt>{t`Another time`}</Txt>
              <DateTimePicker
                value={new Date(form.at)}
                mode='datetime'
                display='compact'
                minimumDate={new Date(now)}
                maximumDate={new Date(now + YEAR_MS)}
                locale={i18n.locale}
                themeVariant={theme.scheme}
                accentColor={theme.tint}
                onValueChange={(_, date) => setForm({ ...form, at: date.getTime() })}
              />
            </View>
          </GroupCard>
          {isPast ? (
            <Txt variant='caption' color={theme.warn} style={{ paddingHorizontal: 23, paddingTop: 8 }}>
              {t`That time has passed, so it starts right away.`}
            </Txt>
          ) : null}
        </>
      ) : null}

      {view.mayAsk ? (
        <>
          <Label hint={t`Its agent may stop to ask for your approval, and wait for it.`}>{t`Good to know`}</Label>
          {view.canRunOnAuto ? (
            <GroupCard>
              <View
                style={{ minHeight: 56, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}
              >
                <View style={{ flex: 1, paddingVertical: 8 }}>
                  <Txt>{t`Let it run on Auto`}</Txt>
                  <Txt variant='caption' tone='secondary'>
                    {t`Its agent then decides for itself what is safe.`}
                  </Txt>
                </View>
                <NativeSwitch label={t`Let it run on Auto`} value={runsOnAuto} onValueChange={setRunsOnAuto} />
              </View>
            </GroupCard>
          ) : null}
        </>
      ) : null}

      <View style={{ paddingHorizontal: 17, paddingTop: 18 }}>
        <Button
          label={form.how === 'at' && !isPast ? t`Plan it` : t`Queue it`}
          kind='primary'
          grow
          disabled={!connected || busy || when === null}
          onPress={() => run(queue)}
        />
      </View>
    </ScrollView>
  )
}
