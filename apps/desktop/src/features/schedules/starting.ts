// A run's history entry is only added after its instructions are read, so this covers the gap before it.
const starting = new Set<string>()

export const isStarting = (scheduleId: string) => starting.has(scheduleId)

export const startOnce = async <T>(scheduleId: string, start: () => Promise<T>): Promise<T | null> => {
  if (starting.has(scheduleId)) return null
  starting.add(scheduleId)
  try {
    return await start()
  } finally {
    starting.delete(scheduleId)
  }
}
