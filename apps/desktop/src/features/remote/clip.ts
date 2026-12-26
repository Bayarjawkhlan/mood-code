const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const byteLength = (text: string) => encoder.encode(text).length

// Cuts on a UTF-8 boundary: a split character decodes to U+FFFD, which is dropped.
export const clipBytes = (text: string, maxBytes: number) => {
  if (text.length * 3 <= maxBytes) return { text, truncated: false }
  const bytes = encoder.encode(text)
  if (bytes.length <= maxBytes) return { text, truncated: false }
  return { text: decoder.decode(bytes.subarray(0, maxBytes)).replace(/�+$/, ''), truncated: true }
}
