// `size` is the split's share of the session area, in percent. A split showing a page has an empty `sessionId`.
export type Split = { id: string; sessionId: string; subId: string | null; size: number; page?: SplitPage }

export type SplitPage = { kind: 'schedules' } | { kind: 'schedule'; scheduleId: string }
