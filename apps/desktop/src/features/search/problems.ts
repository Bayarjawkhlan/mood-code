import { plural, t } from '@lingui/core/macro'
import type { SearchProblem } from '@/lib/ipc'

export const problemText = (problem: SearchProblem) => {
  switch (problem.type) {
    case 'pattern': {
      const { message } = problem
      return t`Invalid regular expression: ${message}`
    }
    case 'unknownGroup': {
      const { group, groups } = problem
      const has = plural(groups, { 0: 'it has no groups', one: 'it has # group', other: 'it has # groups' })
      return t`The search has no group ${group}: ${has}. Write $$ for a dollar sign.`
    }
    case 'glob': {
      const { glob, message } = problem
      return t`${glob} is not a valid pattern: ${message}`
    }
  }
}
