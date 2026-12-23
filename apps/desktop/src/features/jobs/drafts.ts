import { useJobs } from './store'

export const useTextDraft = (key: string) => {
  const text = useJobs((state) => state.drafts[key] ?? '')
  const setDraft = useJobs((state) => state.setDraft)
  return [text, (next: string) => setDraft(key, next)] as const
}
