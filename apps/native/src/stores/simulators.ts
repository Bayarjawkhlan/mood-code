import type { SimulatorNote, SimulatorView } from '@mood-code/protocol'
import { create } from 'zustand'

type SimulatorState = { devices: SimulatorView[] | null; notes: SimulatorNote[]; error: string | null }

const EMPTY: SimulatorState = { devices: null, notes: [], error: null }

export const useSimulators = create<SimulatorState>(() => EMPTY)

export function resetSimulators() {
  useSimulators.setState(EMPTY)
}
