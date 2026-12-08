import { useState } from 'react'

import { Alert, Pressable, TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { QuestionPrompt, QuestionView } from '@mood-code/protocol'

import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { errorMessage, request } from '@/connection/session'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

type Entry = { picked: number[]; text: string }

// Own text wins over the picked options, the same rule the desktop's Questions panel uses.
function answerOf(question: QuestionPrompt, entry: Entry) {
  const own = entry.text.trim()
  if (own) return own
  const labels = entry.picked.flatMap((index) => question.options[index]?.label ?? [])
  return labels.length > 0 ? labels.join(', ') : null
}

function pick(question: QuestionPrompt, entry: Entry, option: number): Entry {
  if (!question.multiSelect) return { ...entry, picked: [option] }
  const picked = entry.picked.includes(option)
    ? entry.picked.filter((index) => index !== option)
    : [...entry.picked, option].sort((a, b) => a - b)
  return { ...entry, picked }
}

function OptionRow({
  number,
  label,
  description,
  selected,
  multiSelect,
  disabled,
  onPress
}: {
  number: number
  label: string
  description: string
  selected: boolean
  multiSelect: boolean
  disabled: boolean
  onPress: () => void
}) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={multiSelect ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected, disabled }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: 10,
        alignItems: 'flex-start',
        padding: 10,
        borderRadius: 12,
        borderCurve: 'continuous',
        backgroundColor: selected ? theme.selected : 'transparent',
        opacity: pressed ? 0.7 : 1
      })}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: multiSelect ? 6 : 11,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: selected ? theme.tint : 'transparent',
          borderWidth: selected ? 0 : 1,
          borderColor: theme.separator
        }}
      >
        {selected && multiSelect ? (
          <Icon name='check' size={12} color={theme.onTint} />
        ) : (
          <Txt variant='caption' weight='semibold' color={selected ? theme.onTint : theme.textSecondary}>
            {number}
          </Txt>
        )}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Txt weight='semibold'>{label}</Txt>
        {description ? (
          <Txt variant='caption' tone='secondary'>
            {description}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  )
}

export function QuestionCard({ threadId, question }: { threadId: string; question: QuestionView }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [entries, setEntries] = useState<Entry[]>(() => question.questions.map(() => ({ picked: [], text: '' })))
  const [sending, setSending] = useState(false)

  const answers = question.questions.map((prompt, index) =>
    answerOf(prompt, entries[index] ?? { picked: [], text: '' })
  )
  const complete = answers.every((answer) => answer !== null)

  const change = (index: number, next: Entry) =>
    setEntries((current) => current.map((entry, at) => (at === index ? next : entry)))

  const submit = async () => {
    if (!complete) return
    setSending(true)
    try {
      await request({
        type: 'answerQuestion',
        threadId,
        requestId: question.requestId,
        answers: answers.map((answer) => answer ?? '')
      })
    } catch (error) {
      setSending(false)
      Alert.alert(t`The answer was not sent`, errorMessage(error))
    }
  }

  return (
    <View
      style={{
        backgroundColor: theme.warningSurface,
        borderRadius: 22,
        borderCurve: 'continuous',
        padding: 16,
        gap: 14
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name='bubble' size={17} color={theme.warning} />
        <Txt weight='semibold' style={{ flex: 1 }}>
          {t`The agent has a question`}
        </Txt>
      </View>
      {question.questions.map((prompt, index) => {
        const entry = entries[index] ?? { picked: [], text: '' }
        return (
          <View key={index} style={{ gap: 6 }}>
            {prompt.header ? (
              <Txt variant='caption' tone='secondary' weight='semibold'>
                {prompt.header}
              </Txt>
            ) : null}
            <Txt selectable>{prompt.question}</Txt>
            {prompt.options.map((option, optionIndex) => (
              <OptionRow
                key={optionIndex}
                number={optionIndex + 1}
                label={option.label}
                description={option.description}
                selected={entry.picked.includes(optionIndex)}
                multiSelect={prompt.multiSelect}
                disabled={sending}
                onPress={() => change(index, pick(prompt, entry, optionIndex))}
              />
            ))}
            <TextInput
              value={entry.text}
              onChangeText={(text) => change(index, { ...entry, text })}
              placeholder={t`Type your own answer, or leave this blank to use the selected option`}
              placeholderTextColor={theme.textSecondary}
              accessibilityLabel={t`Your own answer`}
              editable={!sending}
              multiline
              style={{
                minHeight: 40,
                maxHeight: 120,
                paddingHorizontal: 12,
                paddingVertical: 10,
                borderRadius: 12,
                borderCurve: 'continuous',
                backgroundColor: theme.background,
                color: theme.text,
                fontFamily: FONTS.regular,
                fontSize: 15
              }}
            />
          </View>
        )
      })}
      <Pressable
        onPress={() => void submit()}
        disabled={!complete || sending}
        accessibilityRole='button'
        style={({ pressed }) => ({
          height: 42,
          borderRadius: 21,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.tint,
          opacity: !complete || sending ? 0.5 : pressed ? 0.75 : 1
        })}
      >
        <Txt variant='meta' weight='semibold' color={theme.onTint}>
          {t`Submit`}
        </Txt>
      </Pressable>
    </View>
  )
}
