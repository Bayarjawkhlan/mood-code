import { useState } from 'react'

import { ActivityIndicator, Alert, Image, Pressable, TextInput, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { ModelPick, ProviderView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import Animated from 'react-native-reanimated'

import { Glass } from '@/components/glass'
import { Icon } from '@/components/icon'
import { errorMessage } from '@/connection/session'
import { ModelMenu } from '@/features/threads/model-menu'
import { appear, disappear, reflow } from '@/lib/motion'
import { MAX_IMAGES, MAX_IMAGE_BYTES, type PickedImage, imageBytes, pickImages } from '@/lib/pick-images'
import { useDictation } from '@/lib/use-dictation'
import { FONTS } from '@/theme/fonts'
import { useTheme } from '@/theme/use-theme'

type Props = {
  placeholder: string
  disabled: boolean
  canAttach: boolean
  providers: readonly ProviderView[]
  pick: ModelPick | null
  onPick: (pick: ModelPick) => void
  onSend: (text: string, images: PickedImage[]) => Promise<unknown>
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
        style={{ width: 58, height: 58, borderRadius: 12, borderCurve: 'continuous', backgroundColor: theme.selected }}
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
  onPress: () => void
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
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: active ? theme.dangerSurface : 'transparent',
        opacity: pressed ? 0.6 : 1
      })}
    >
      <Icon
        name={icon}
        size={icon === 'plus' ? 20 : 19}
        color={disabled ? theme.textDisabled : active ? theme.danger : theme.text}
      />
    </Pressable>
  )
}

export function NewThreadComposer({ placeholder, disabled, canAttach, providers, pick, onPick, onSend }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const [text, setText] = useState('')
  const [images, setImages] = useState<PickedImage[]>([])
  const [busy, setBusy] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const dictation = useDictation(text, setText)

  const empty = text.trim().length === 0 && images.length === 0
  const canSend = !empty && !busy && !disabled

  const attach = async () => {
    setAttaching(true)
    try {
      const picked = await pickImages(MAX_IMAGES - images.length)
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
    setBusy(true)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    try {
      await onSend(text.trim(), images)
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)
      const reason = errorMessage(error)
      Alert.alert(t`Could not start the thread`, t`${reason} Your prompt is still in the box.`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Glass interactive style={{ borderRadius: 26, borderCurve: 'continuous' }}>
      {images.length > 0 ? (
        // A plain row, not a scroll view: a form sheet would take a scroll view for its own drag.
        <View style={{ flexDirection: 'row', paddingHorizontal: 14, paddingTop: 10, gap: 4 }}>
          {images.map((image, index) => (
            <Thumbnail
              key={image.uri}
              image={image}
              onRemove={() => setImages(images.filter((_, at) => at !== index))}
            />
          ))}
        </View>
      ) : null}
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={theme.textSecondary}
        multiline
        autoFocus
        editable={!disabled && !busy}
        accessibilityLabel={t`First prompt`}
        selectionColor={theme.tint}
        style={{
          minHeight: 64,
          maxHeight: 180,
          paddingHorizontal: 18,
          paddingTop: 14,
          paddingBottom: 6,
          fontFamily: FONTS.regular,
          fontSize: 17,
          lineHeight: 22,
          color: theme.text
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 9, paddingBottom: 9, gap: 4 }}>
        {canAttach ? (
          attaching ? (
            <View style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color={theme.textSecondary} />
            </View>
          ) : (
            <ToolButton
              icon='plus'
              label={t`Attach photos`}
              onPress={() => void attach()}
              disabled={busy || images.length >= MAX_IMAGES}
            />
          )
        ) : null}
        <View style={{ flex: 1, alignItems: 'flex-end' }}>
          {pick && providers.length > 0 ? <ModelMenu providers={providers} pick={pick} onPick={onPick} /> : null}
        </View>
        <ToolButton
          icon={dictation.listening ? 'micFill' : 'mic'}
          label={dictation.listening ? t`Stop dictation` : t`Dictate`}
          onPress={dictation.toggle}
          disabled={busy || disabled}
          active={dictation.listening}
        />
        <Pressable
          onPress={() => void submit()}
          disabled={!canSend}
          accessibilityRole='button'
          accessibilityLabel={t`Start thread`}
          accessibilityState={{ disabled: !canSend, busy }}
          hitSlop={6}
          style={({ pressed }) => ({
            width: 34,
            height: 34,
            borderRadius: 17,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: canSend ? theme.tint : theme.tintMuted,
            opacity: pressed ? 0.7 : 1
          })}
        >
          {busy ? (
            <ActivityIndicator color={theme.onTint} size='small' />
          ) : (
            <Icon name='arrowUp' size={16} weight='bold' color={theme.onTint} />
          )}
        </Pressable>
      </View>
    </Glass>
  )
}
