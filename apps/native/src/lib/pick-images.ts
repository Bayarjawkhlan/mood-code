import { Alert, Linking } from 'react-native'

import { msg } from '@lingui/core/macro'
import type { PromptImage } from '@mood-code/protocol'
import * as DocumentPicker from 'expo-document-picker'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'

import { i18n } from '@/locales/i18n'

export type PickedImage = PromptImage & { uri: string }

export type ImageSource = 'library' | 'camera' | 'files'

type Chosen = { uri: string; name: string | null }

export const MAX_IMAGES = 4
// Base64 of every image together, under the 4 MB frame with room for the prompt and the envelope.
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const MAX_EDGE = 1600

async function shrink(chosen: Chosen, index: number): Promise<PickedImage | null> {
  const context = ImageManipulator.manipulate(chosen.uri, { maxWidth: MAX_EDGE, maxHeight: MAX_EDGE })
  const image = await context.renderAsync()
  const saved = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG, base64: true })
  if (!saved.base64) return null
  const stem = (chosen.name ?? `photo-${index + 1}`).replace(/\.[^.]+$/, '')
  return { uri: saved.uri, name: `${stem}.jpg`, mediaType: 'image/jpeg', dataBase64: saved.base64 }
}

async function cameraAllowed() {
  const permission = await ImagePicker.requestCameraPermissionsAsync()
  if (permission.granted) return true
  Alert.alert(i18n._(msg`Camera needs permission`), i18n._(msg`Allow the camera for Mood Code in Settings.`), [
    { text: i18n._(msg`Not now`), style: 'cancel' },
    { text: i18n._(msg`Open Settings`), onPress: () => void Linking.openSettings() }
  ])
  return false
}

async function choose(source: ImageSource, limit: number): Promise<Chosen[] | null> {
  if (source === 'files') {
    const result = await DocumentPicker.getDocumentAsync({
      type: 'image/*',
      multiple: limit > 1,
      copyToCacheDirectory: true
    })
    if (result.canceled) return null
    return result.assets.map((asset) => ({ uri: asset.uri, name: asset.name }))
  }
  if (source === 'camera' && !(await cameraAllowed())) return null
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1 }
  const result =
    source === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync({
          ...options,
          allowsMultipleSelection: limit > 1,
          selectionLimit: limit
        })
  if (result.canceled) return null
  return result.assets.map((asset) => ({ uri: asset.uri, name: asset.fileName ?? null }))
}

// null: the user closed the picker.
export async function pickImages(source: ImageSource, limit: number): Promise<PickedImage[] | null> {
  const chosen = await choose(source, limit)
  if (!chosen) return null
  const images = await Promise.all(chosen.slice(0, limit).map(shrink))
  return images.filter((image): image is PickedImage => image !== null)
}

export function imageBytes(images: readonly PromptImage[]) {
  return images.reduce((total, image) => total + image.dataBase64.length, 0)
}

export function promptImages(images: readonly PickedImage[]): PromptImage[] {
  return images.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 }))
}
