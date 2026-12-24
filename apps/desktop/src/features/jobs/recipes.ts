import type { MessageDescriptor } from '@lingui/core'
import {
  BUILT_IN_RECIPES,
  FALLBACK_RECIPE,
  RECIPE_HINTS,
  RECIPE_HINTS_WITHOUT_CHECK,
  RECIPE_LABELS,
  STAGES,
  STAGE_LABELS
} from './constants'
import type { Job, JobKind, JobStage, Recipe, RecipeId } from './types'

const isBuiltInId = (id: RecipeId): id is keyof typeof RECIPE_LABELS => id in RECIPE_LABELS

const standard: Recipe = BUILT_IN_RECIPES.find(({ id }) => id === FALLBACK_RECIPE) ?? BUILT_IN_RECIPES[0]

const auto: Recipe = BUILT_IN_RECIPES.find(({ id }) => id === 'auto') ?? BUILT_IN_RECIPES[0]

// Made once: a selector that returned a new object each time would make its component draw for ever.
const AUTO_FOR = {
  research: { ...auto, stages: ['build'] },
  small: { ...auto, stages: ['build', 'check'] },
  code: { ...auto, stages: ['build', 'check', 'review', 'fix'] }
} as const satisfies Record<JobKind, Recipe>

export const isAuto = ({ id }: Pick<Recipe, 'id'>) => id === 'auto'

type Kinded = Pick<Job, 'kind' | 'wantsReview'>

// What the user picked wins over the kind, so every other recipe stays as it is.
export const followKind = (recipe: Recipe, { kind, wantsReview }: Kinded): Recipe =>
  isAuto(recipe) ? AUTO_FOR[kind === 'code' && !wantsReview ? 'small' : kind] : recipe

// A job whose own recipe was deleted follows Standard.
export const recipeOf = (job: Pick<Job, 'recipe'> & Kinded, own: ReadonlyArray<Recipe>): Recipe =>
  followKind([...BUILT_IN_RECIPES, ...own].find(({ id }) => id === job.recipe) ?? standard, job)

export const builtInLabel = (id: RecipeId) => (isBuiltInId(id) ? RECIPE_LABELS[id] : null)

// A small change has no stage of its own for it, but a failed check still goes back to its agent first.
export const canFix = (recipe: Recipe) => hasStage(recipe, 'fix') || isAuto(recipe)

export const hasStage = (recipe: Recipe, stage: JobStage) => recipe.stages.includes(stage)

// The gate finds the first stage by its place in the list, so the order must not depend on what was switched on last.
export const withStage = (recipe: Recipe, stage: JobStage, isOn: boolean): Recipe => {
  const wanted = new Set(recipe.stages)
  if (isOn) wanted.add(stage)
  else wanted.delete(stage)
  wanted.add('build')
  if (!wanted.has('check') && !wanted.has('review')) wanted.delete('fix')
  return { ...recipe, stages: STAGES.filter((known) => wanted.has(known)) }
}

export const recipeHint = (
  recipe: Recipe,
  { translate, runsCheck }: { translate: (message: MessageDescriptor) => string; runsCheck: boolean }
) =>
  isBuiltInId(recipe.id)
    ? translate((runsCheck ? RECIPE_HINTS : RECIPE_HINTS_WITHOUT_CHECK)[recipe.id])
    : recipe.stages
        .filter((stage) => runsCheck || stage !== 'check')
        .map((stage) => translate(STAGE_LABELS[stage]))
        .join(' · ')
