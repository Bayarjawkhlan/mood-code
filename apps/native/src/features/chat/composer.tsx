import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react'

import {
  ActivityIndicator,
  Alert,
  type HostInstance,
  Image,
  Pressable,
  Text,
  TextInput,
  type TextInputInstance,
  View
} from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { Plural, useLingui } from '@lingui/react/macro'
import type { ComposerTarget } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { Txt } from '@/components/text'
import { errorMessage } from '@/connection/session'
import { ComposerMenu } from '@/features/chat/composer-menu'
import { SuggestionChips } from '@/features/chat/suggestion-chips'
import { replaceToken, tokenAt } from '@/features/chat/tokens'
import { appear, disappear, reflow } from '@/lib/motion'
import {
  type ImageSource,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  type PickedImage,
  imageBytes,
  pickImages
} from '@/lib/pick-images'
import { useDictation } from '@/lib/use-dictation'
import { useConnection } from '@/stores/connection'
import { type Draft, draftOf, keepDraft, onPlacedText } from '@/stores/drafts'
import { FONTS } from '@/theme/fonts'
import { RADIUS } from '@/theme/identity'
import { useTheme } from '@/theme/use-theme'

const BUTTON = 34
const GAP = 4
const EDGE = 7
const TEXT_INSET = 11
const FONT_SIZE = 17
const LINE_HEIGHT = 22
// UITextView and Text wrap a few points apart; measuring narrower flips to two rows before the input wraps.
const WRAP_SLACK = 4
const SOURCES: readonly ImageSource[] = ['library', 'camera', 'files']

export type ComposerHandle = { restore: (draft: Draft) => void }

type Props = {
  ref?: Ref<ComposerHandle>
  placeholder: string
  inputLabel: string
  sendLabel: string
  failedTitle: string
  disabled: boolean
  canAttach: boolean
  alwaysStacked?: boolean
  accessory?: ReactNode
  autoFocus?: boolean
  running?: boolean
  queued?: number
  // Where the / and @ menus look things up; without it there are none.
  target?: ComposerTarget
  // The menus stay below this distance from the top of the window.
  menuTop?: number
  // Keeps what is typed while the thread is not on screen.
  threadId?: string
  suggestions?: readonly string[]
  controls?: ReactNode
  onSend: (text: string, images: PickedImage[]) => Promise<unknown>
  onStop?: () => Promise<unknown>
}

function Thumbnail({ image, onRemove }: { image: PickedImage; onRemove: () => void }) {
  const theme = useTheme()
  const { t } = useLingui()
  const name = image.name
  return (
    <Animated.View entering={appear} exiting={disappear} layout={reflow} style={{ paddingTop: 6, paddingRight: 6 }}>
      <Image
        source={{ uri: image.uri }}
        accessibilityIgnoresInvertColors
        style={{ width: 58, height: 58, borderRadius: RADIUS, backgroundColor: theme.selected }}
      />
      <Pressable
        onPress={onRemove}
        accessibilityRole='button'
        accessibilityLabel={t`Remove ${name}`}
        hitSlop={8}
        style={{ position: 'absolute', top: 0, right: 0 }}
      >
        <Icon name='xCircleFill' size={20} color={theme.textSecondary} />
      </Pressable>
    </Animated.View>
  )
}

function ToolButton({
  icon,
  label,
  onPress,
  disabled,
  active
}: {
  icon: 'plus' | 'mic' | 'micFill'
  label: string
  onPress?: () => void
  disabled?: boolean
  active?: boolean
}) {
  const theme = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected: active }}
      hitSlop={6}
      style={({ pressed }) => ({
        width: BUTTON,
        height: BUTTON,
        borderRadius: BUTTON / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? theme.dangerSurface : 'transparent',
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Icon
        name={icon}
        size={icon === 'plus' ? 21 : 19}
        color={disabled ? theme.textDisabled : active ? theme.danger : theme.text}
      />
    </Pressable>
  )
}

function AttachButton({
  attaching,
  full,
  disabled,
  onChoose
}: {
  attaching: boolean
  full: boolean
  disabled: boolean
  onChoose: (source: ImageSource) => void
}) {
  const theme = useTheme()
  const { t } = useLingui()
  if (attaching) {
    return (
      <View style={{ width: BUTTON, height: BUTTON, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={theme.textSecondary} />
      </View>
    )
  }
  if (full || disabled) return <ToolButton icon='plus' label={t`Attach photos`} disabled />
  const actions: MenuAction[] = [
    { id: 'library', title: t`Photo Library`, image: 'photo.on.rectangle' },
    { id: 'camera', title: t`Take Photo`, image: 'camera' },
    { id: 'files', title: t`Choose Files`, image: 'folder' }
  ]
  const choose = (event: string) => {
    const source = SOURCES.find((candidate) => candidate === event)
    if (source) onChoose(source)
  }
  return (
    <MenuView
      actions={actions}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
      colorScheme={theme.scheme}
    >
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={t`Attach photos`}
        style={{ width: BUTTON, height: BUTTON, alignItems: 'center', justifyContent: 'center' }}
      >
        <Icon name='plus' size={21} color={theme.text} />
      </View>
    </MenuView>
  )
}

const NO_SUGGESTIONS: readonly string[] = []

export function Composer({
  ref,
  placeholder,
  inputLabel,
  sendLabel,
  failedTitle,
  disabled,
  canAttach,
  alwaysStacked = false,
  accessory,
  autoFocus,
  running = false,
  queued = 0,
  target,
  menuTop = 0,
  threadId,
  suggestions = NO_SUGGESTIONS,
  controls,
  onSend,
  onStop
}: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const input = useRef<TextInputInstance>(null)
  const box = useRef<HostInstance>(null)
  const [text, setText] = useState(() => draftOf(threadId).text)
  const [images, setImages] = useState<PickedImage[]>(() => draftOf(threadId).images)
  const [cursor, setCursor] = useState(0)
  const [focused, setFocused] = useState(false)
  const [boxTop, setBoxTop] = useState(0)
  const [busy, setBusy] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [width, setWidth] = useState(0)
  const [lines, setLines] = useState(1)
  const dictationLanguage = useConnection((state) => state.settings.dictationLanguage)
  const returnKey = useConnection((state) => state.settings.returnKey)
  const dictation = useDictation(text, setText, dictationLanguage)

  useEffect(() => {
    if (threadId !== undefined) keepDraft(threadId, { text, images })
  }, [threadId, text, images])

  useEffect(() => {
    if (threadId === undefined) return
    return onPlacedText(threadId, (draft) => {
      setText(draft.text)
      setImages(draft.images)
      setCursor(draft.text.length)
    })
  }, [threadId])

  useImperativeHandle(ref, () => ({
    restore: (draft) => {
      setText(draft.text)
      setImages(draft.images)
      setCursor(draft.text.length)
      input.current?.focus()
    }
  }))

  const empty = text.trim().length === 0 && images.length === 0
  const showStop = running && empty && onStop !== undefined
  const canSend = !empty && !busy && !disabled
  const sendEnabled = showStop ? !busy : canSend
  const stacked = alwaysStacked || lines > 1
  const buttonsBeside = (canAttach ? 3 : 2) * (BUTTON + GAP)
  const token = target && focused ? tokenAt(text, Math.min(cursor, text.length)) : null
  const showSuggestions = suggestions.length > 0 && !running && !disabled && text === '' && images.length === 0
  const singleLineWidth = width - 2 * EDGE - buttonsBeside - (canAttach ? GAP : TEXT_INSET) - WRAP_SLACK

  const measureBox = () => box.current?.measureInWindow((_x, y) => setBoxTop(y))

  const placeText = (next: string, at: number) => {
    setText(next)
    setCursor(at)
    // The native field takes the new text first; before that the position would be past its end.
    requestAnimationFrame(() => input.current?.setSelection(at, at))
  }

  const insert = (inserted: string) => {
    if (!token) return
    const next = replaceToken(text, token, inserted)
    placeText(next.text, next.cursor)
  }

  const suggest = (prompt: string) => {
    placeText(prompt, prompt.length)
    input.current?.focus()
  }

  const attach = async (source: ImageSource) => {
    setAttaching(true)
    try {
      const picked = await pickImages(source, MAX_IMAGES - images.length)
      if (!picked || picked.length === 0) return
      const next = [...images, ...picked].slice(0, MAX_IMAGES)
      if (imageBytes(next) > MAX_IMAGE_BYTES) {
        Alert.alert(t`Too much to send`, t`Those images are too large to send together. Choose fewer.`)
        return
      }
      setImages(next)
    } catch (error) {
      Alert.alert(t`Could not attach the photo`, errorMessage(error))
    } finally {
      setAttaching(false)
    }
  }

  const submit = async () => {
    if (!canSend) return
    dictation.stop()
    const draft = text
    const sent = images
    setBusy(true)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    try {
      await onSend(draft.trim(), sent)
      // The thread may be off screen by now, and its kept draft would come back with it.
      if (threadId !== undefined && draftOf(threadId).text === draft) keepDraft(threadId, { text: '', images: [] })
      setText((current) => (current === draft ? '' : current))
      setImages((current) => (current === sent ? [] : current))
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      const reason = errorMessage(error)
      Alert.alert(failedTitle, t`${reason} Your message is still in the box.`)
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    setBusy(true)
    try {
      await onStop?.()
    } catch (error) {
      Alert.alert(t`Could not stop the turn`, errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const attachButton = canAttach ? (
    <Animated.View entering={appear} layout={reflow}>
      <AttachButton
        attaching={attaching}
        full={images.length >= MAX_IMAGES}
        disabled={busy}
        onChoose={(source) => void attach(source)}
      />
    </Animated.View>
  ) : null

  const trailingButtons = (
    <Animated.View entering={appear} layout={reflow} style={{ flexDirection: 'row', gap: GAP }}>
      <ToolButton
        icon={dictation.listening ? 'micFill' : 'mic'}
        label={dictation.listening ? t`Stop dictation` : t`Dictate`}
        onPress={dictation.toggle}
        disabled={busy || disabled}
        active={dictation.listening}
      />
      <Pressable
        onPress={() => void (showStop ? stop() : submit())}
        disabled={!sendEnabled}
        accessibilityRole='button'
        accessibilityLabel={showStop ? t`Stop the turn` : sendLabel}
        accessibilityState={{ disabled: !sendEnabled, busy }}
        hitSlop={6}
        style={({ pressed }) => ({
          width: BUTTON,
          height: BUTTON,
          borderRadius: BUTTON / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: showStop || canSend ? theme.text : theme.raise,
          opacity: pressed ? 0.7 : 1
        })}
      >
        {busy && !showStop ? (
          <ActivityIndicator color={theme.background} size='small' />
        ) : (
          <Icon
            name={showStop ? 'stop' : 'arrowUp'}
            size={showStop ? 12 : 16}
            weight='bold'
            color={showStop || canSend ? theme.background : theme.textTertiary}
          />
        )}
      </Pressable>
    </Animated.View>
  )

  return (
    <View>
      {queued > 0 ? (
        <Animated.View
          entering={appear}
          exiting={disappear}
          style={{
            alignSelf: 'center',
            marginBottom: 8,
            paddingHorizontal: 12,
            paddingVertical: 5,
            borderRadius: RADIUS,
            backgroundColor: theme.surfaceGroup
          }}
        >
          <Txt variant='caption' tone='secondary'>
            <Plural
              value={queued}
              one='# message queued · sends when this turn ends'
              other='# messages queued · sends when this turn ends'
            />
          </Txt>
        </Animated.View>
      ) : null}
      {showSuggestions ? (
        <View style={{ marginBottom: controls ? 0 : 8 }}>
          <SuggestionChips prompts={suggestions} onPick={suggest} />
        </View>
      ) : null}
      {controls}
      <View ref={box} onLayout={measureBox}>
        {token && target && boxTop > 0 ? (
          <ComposerMenu token={token} target={target} height={boxTop - menuTop} onInsert={insert} />
        ) : null}
        <Glass interactive style={{ borderRadius: RADIUS }}>
          <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
            {!alwaysStacked && width > 0 ? (
              <Text
                aria-hidden
                importantForAccessibility='no-hide-descendants'
                pointerEvents='none'
                onTextLayout={(event) => setLines(Math.max(1, event.nativeEvent.lines.length))}
                style={{
                  position: 'absolute',
                  opacity: 0,
                  width: Math.max(singleLineWidth, 1),
                  fontFamily: FONTS.regular,
                  fontSize: FONT_SIZE,
                  lineHeight: LINE_HEIGHT
                }}
              >
                {text.endsWith('\n') ? `${text} ` : text}
              </Text>
            ) : null}
            <LayoutAnimationConfig skipEntering>
              {images.length > 0 ? (
                // A plain row, not a scroll view: a form sheet would take a scroll view for its own drag.
                <View style={{ flexDirection: 'row', paddingHorizontal: 14, paddingTop: 10, gap: GAP }}>
                  {images.map((image, index) => (
                    <Thumbnail
                      key={image.uri}
                      image={image}
                      onRemove={() => setImages(images.filter((_, at) => at !== index))}
                    />
                  ))}
                </View>
              ) : null}
              <Animated.View
                layout={reflow}
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-end',
                  gap: GAP,
                  paddingHorizontal: EDGE,
                  paddingTop: EDGE,
                  paddingBottom: stacked ? 0 : EDGE
                }}
              >
                {stacked ? null : attachButton}
                <Animated.View layout={reflow} style={{ flex: 1 }}>
                  <TextInput
                    ref={input}
                    value={text}
                    onChangeText={setText}
                    onSelectionChange={({ nativeEvent }) => {
                      setCursor(nativeEvent.selection.end)
                      if (target) measureBox()
                    }}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    placeholder={placeholder}
                    placeholderTextColor={theme.textSecondary}
                    multiline
                    submitBehavior={returnKey === 'send' ? 'submit' : 'newline'}
                    returnKeyType={returnKey === 'send' ? 'send' : 'default'}
                    onSubmitEditing={returnKey === 'send' ? () => void submit() : undefined}
                    autoFocus={autoFocus}
                    editable={!disabled}
                    accessibilityLabel={inputLabel}
                    selectionColor={theme.tint}
                    style={{
                      minHeight: alwaysStacked ? 56 : BUTTON,
                      maxHeight: 160,
                      paddingLeft: stacked || !canAttach ? TEXT_INSET : GAP,
                      paddingRight: stacked ? TEXT_INSET : 0,
                      paddingTop: 6,
                      paddingBottom: 6,
                      fontFamily: FONTS.regular,
                      fontSize: FONT_SIZE,
                      lineHeight: LINE_HEIGHT,
                      color: theme.text
                    }}
                  />
                </Animated.View>
                {stacked ? null : trailingButtons}
              </Animated.View>
              {stacked ? (
                <Animated.View
                  entering={appear}
                  layout={reflow}
                  style={{ flexDirection: 'row', alignItems: 'center', padding: EDGE, paddingTop: GAP, gap: GAP }}
                >
                  {attachButton}
                  <View style={{ flex: 1, alignItems: 'flex-end' }}>{accessory}</View>
                  {trailingButtons}
                </Animated.View>
              ) : null}
            </LayoutAnimationConfig>
          </View>
        </Glass>
      </View>
    </View>
  )
}
