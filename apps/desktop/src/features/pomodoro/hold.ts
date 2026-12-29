export type Hold = { isDown: boolean; since: number; from: number }

export const RELEASED: Hold = { isDown: false, since: 0, from: 0 }

// From 0 to 1. Letting go drains it at the speed it filled, so a slip costs only a little.
export const holdProgress = ({ isDown, since, from }: Hold, now: number, holdMs: number) => {
  const change = Math.max(0, now - since) / holdMs
  return Math.min(1, Math.max(0, isDown ? from + change : from - change))
}

export const turnHold = (hold: Hold, isDown: boolean, now: number, holdMs: number): Hold =>
  hold.isDown === isDown ? hold : { isDown, since: now, from: holdProgress(hold, now, holdMs) }
