import type { ApprovalKind } from '@/lib/ipc'

export type PendingApproval = { requestId: string; kind: ApprovalKind; tool: string; detail: string }

// `dirs` may be granted to the agent; `withheld` are attached as paths only.
export type DirGrantRequest = { dirs: Array<string>; withheld: Array<string>; resolve: (granted: boolean) => void }
