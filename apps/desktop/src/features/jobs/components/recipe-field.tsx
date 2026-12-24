import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { EditorField } from '@/features/schedules/components/editor-layout'
import type { ProjectId } from '@/features/workspace/types'
import { useTranslate } from '@/lib/i18n'
import { BUILT_IN_RECIPES, RECIPE_LABELS } from '../constants'
import { useJobDialogs } from '../dialogs'
import { hasStage, recipeHint, recipeOf } from '../recipes'
import { useJobs } from '../store'
import type { JobDraft, RecipeId } from '../types'
import { TextButton } from './detail-part'

type RecipeFieldProps = {
  job: Pick<JobDraft, 'recipe' | 'kind' | 'wantsReview'>
  projectId: ProjectId | null
  onChange: (recipe: RecipeId) => void
}

export const RecipeField = ({ job, projectId, onChange }: RecipeFieldProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const recipes = useJobs((state) => state.recipes)
  const command = useJobs((state) => (projectId === null ? null : (state.checks[projectId]?.command ?? null)))
  const setRecipesOpen = useJobDialogs((state) => state.setRecipesOpen)
  const setCheckFor = useJobDialogs((state) => state.setCheckFor)

  const recipe = recipeOf(job, recipes)
  return (
    <EditorField label={t`Recipe`} htmlFor='job-recipe'>
      <div className='flex flex-wrap items-center gap-1.5'>
        <Select value={recipe.id} onValueChange={onChange}>
          <SelectTrigger id='job-recipe' size='sm' className='min-w-40 text-[13px]'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position='popper' align='start'>
            <SelectGroup>
              {BUILT_IN_RECIPES.map(({ id }) => (
                <SelectItem key={id} value={id} className='text-[13px]'>
                  {translate(RECIPE_LABELS[id])}
                </SelectItem>
              ))}
              {recipes.map(({ id, name }) => (
                <SelectItem key={id} value={id} className='text-[13px]'>
                  {name === '' ? t`Without a name` : name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        <Button variant='ghost' size='xs' onClick={() => setRecipesOpen(true)} className='text-fg2'>
          <Trans>Recipes…</Trans>
        </Button>
      </div>
      <p className='text-[12px] text-muted-foreground'>
        {recipeHint(recipe, { translate, runsCheck: projectId === null || command !== null })}
      </p>
      {projectId !== null && hasStage(recipe, 'check') ? (
        <p className='flex flex-wrap items-baseline gap-x-2 text-[12px] text-muted-foreground'>
          {command === null ? (
            <span>
              <Trans>Your check is left out for now: this project has no command for it yet.</Trans>
            </span>
          ) : (
            <span>
              <Trans>Your check is</Trans>{' '}
              <code className='font-mono text-[11.5px] wrap-anywhere text-fg2'>{command}</code>
            </span>
          )}
          <TextButton onClick={() => setCheckFor(projectId)}>
            {command === null ? <Trans>Set a command</Trans> : <Trans>Change the command</Trans>}
          </TextButton>
        </p>
      ) : null}
    </EditorField>
  )
}
