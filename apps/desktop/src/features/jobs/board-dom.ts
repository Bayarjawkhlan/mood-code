export const cardOf = (jobId: string) => document.querySelector<HTMLElement>(`[data-job-card="${CSS.escape(jobId)}"]`)

// The card is drawn again in another column after a move, so it takes the focus once that has happened.
export const focusCard = (jobId: string) =>
  requestAnimationFrame(() => {
    const card = cardOf(jobId)
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    card?.querySelector<HTMLElement>('[data-job-button]')?.focus({ preventScroll: true })
  })
