import type { MessageDescriptor } from '@lingui/core'
import {
  BUILT_IN_RECIPES,
  DEFAULT_RECIPE,
  RECIPE_HINTS,
  RECIPE_HINTS_WITHOUT_CHECK,
  RECIPE_LABELS,
  STAGES,
  STAGE_LABELS
} from './constants'
import type { Job, JobStage, Recipe, RecipeId } from './types'

const isBuiltInId = (id: RecipeId): id is keyof typeof RECIPE_LABELS => id in RECIPE_LABELS

const standard: Recipe = BUILT_IN_RECIPES.find(({ id }) => id === DEFAULT_RECIPE) ?? BUILT_IN_RECIPES[0]

// A job whose own recipe was deleted follows the usual one.
export const recipeOf = (job: Pick<Job, 'recipe'>, own: ReadonlyArray<Recipe>): Recipe =>
  [...BUILT_IN_RECIPES, ...own].find(({ id }) => id === job.recipe) ?? standard

export const builtInLabel = (id: RecipeId) => (isBuiltInId(id) ? RECIPE_LABELS[id] : null)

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
