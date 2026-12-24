type SaveStep = (docId: string) => Promise<void>

const steps = new Set<SaveStep>()

// Runs before the formatter on every save that tidies up. It has to end on its own, since the save waits for it.
export const onBeforeSave = (step: SaveStep) => void steps.add(step)

export const runSaveSteps = async (docId: string) => {
  for (const step of steps) await step(docId)
}
