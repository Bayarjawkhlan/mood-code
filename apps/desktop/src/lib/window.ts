declare global {
  interface Window {
    // Set by Rust's initialization script in an IDE window: the location key of the project it shows.
    __MOOD_IDE_KEY__?: unknown
  }
}

const key = typeof window === 'undefined' ? undefined : window.__MOOD_IDE_KEY__

export const ideWindowKey: string | null = typeof key === 'string' ? key : null

export const isIdeWindow = ideWindowKey !== null
