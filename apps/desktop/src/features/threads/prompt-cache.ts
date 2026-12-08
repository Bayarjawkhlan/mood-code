// Claude's default prompt cache lifetime; a turn sent within it rereads the thread from the cache.
export const PROMPT_CACHE_TTL_MS = 5 * 60 * 1000

export const cacheMsLeft = (endedAt: number, now: number, ttlMs = PROMPT_CACHE_TTL_MS) =>
  Math.min(ttlMs, Math.max(0, endedAt + ttlMs - now))

// Rounded up, so the timer reads 0:00 only once the cache has expired.
export const formatCacheCountdown = (msLeft: number) => {
  const seconds = Math.ceil(Math.max(0, msLeft) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
