export type Thumbnail = { id: string; mediaType: string; dataBase64: string }

export const partsOf = (dataUrl: string) => {
  const match = /^data:([\w/+.-]+);base64,(.+)$/s.exec(dataUrl)
  return match?.[1] && match[2] ? { mediaType: match[1], dataBase64: match[2] } : null
}

// One per owner: a new picture replaces the one made of the last.
export const thumbnailShelf = (shrink: (dataUrl: string) => Promise<string>) => {
  const kept = new Map<string, Thumbnail>()
  return async (ownerId: string, id: string, read: () => Promise<string | null>) => {
    const known = kept.get(ownerId)
    if (known?.id === id) return known
    const dataUrl = await read()
    const small = dataUrl === null ? null : partsOf(await shrink(dataUrl))
    if (!small) return null
    const made: Thumbnail = { id, ...small }
    kept.set(ownerId, made)
    return made
  }
}
