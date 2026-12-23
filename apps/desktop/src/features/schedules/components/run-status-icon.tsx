import { StatusRing } from '@/components/status-ring'
import { runRing } from '../labels'
import type { ScheduleRun } from '../types'

type RunStatusIconProps = { run: ScheduleRun; needsYou: boolean }

export const RunStatusIcon = ({ run, needsYou }: RunStatusIconProps) => <StatusRing state={runRing(run, needsYou)} />
