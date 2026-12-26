let turn = 0

export function dropHeldActs() {
  turn += 1
}

// An act that waits for an answer, Face ID or a connection was shown for one computer. Take this before the wait and
// ask it after: false means that another computer is in use by now, and nothing may be sent.
export function holdAct() {
  const held = turn
  return () => held === turn
}
