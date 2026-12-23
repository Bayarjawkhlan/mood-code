import { BUILT_IN_RECIPES, DEFAULT_RECIPE, RECIPE_LABELS } from './constants'
import type { Job, JobStage, Recipe, RecipeId } from './types'

const isBuiltInId = (id: RecipeId): id is keyof typeof RECIPE_LABELS => id in RECIPE_LABELS

const standard: Recipe = BUILT_IN_RECIPES.find(({ id }) => id === DEFAULT_RECIPE) ?? BUILT_IN_RECIPES[0]

// A job whose own recipe was deleted follows the usual one.
export const recipeOf = (job: Pick<Job, 'recipe'>, own: ReadonlyArray<Recipe>): Recipe =>
  [...BUILT_IN_RECIPES, ...own].find(({ id }) => id === job.recipe) ?? standard

export const builtInLabel = (id: RecipeId) => (isBuiltInId(id) ? RECIPE_LABELS[id] : null)

export const hasStage = (recipe: Recipe, stage: JobStage) => recipe.stages.includes(stage)
