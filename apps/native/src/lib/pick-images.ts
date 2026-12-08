import type { PromptImage } from '@mood-code/protocol'
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import * as ImagePicker from 'expo-image-picker'

export type PickedImage = PromptImage & { uri: string }

export const MAX_IMAGES = 4
// Base64 of every image together, under the 4 MB frame with room for the prompt and the envelope.
export const MAX_IMAGE_BYTES = 3 * 1024 * 1024
const MAX_EDGE = 1600

async function shrink(asset: ImagePicker.ImagePickerAsset, index: number): Promise<PickedImage | null> {
  const landscape = asset.width >= asset.height
  const context = ImageManipulator.manipulate(asset.uri)
  if (Math.max(asset.width, asset.height) > MAX_EDGE) {
    context.resize(landscape ? { width: MAX_EDGE } : { height: MAX_EDGE })
  }
  const image = await context.renderAsync()
  const saved = await image.saveAsync({ compress: 0.7, format: SaveFormat.JPEG, base64: true })
  if (!saved.base64) return null
  const stem = (asset.fileName ?? `photo-${index + 1}`).replace(/\.[^.]+$/, '')
  return { uri: saved.uri, name: `${stem}.jpg`, mediaType: 'image/jpeg', dataBase64: saved.base64 }
}

// null: the user closed the picker.
export async function pickImages(limit: number): Promise<PickedImage[] | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    quality: 1
  })
  if (result.canceled) return null
  const images = await Promise.all(result.assets.slice(0, limit).map(shrink))
  return images.filter((image): image is PickedImage => image !== null)
}

export function imageBytes(images: readonly PromptImage[]) {
  return images.reduce((total, image) => total + image.dataBase64.length, 0)
}
