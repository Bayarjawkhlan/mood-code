import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { EditorField } from '@/features/schedules/components/editor-layout'
import { newId } from '@/features/workspace/store'
import { useTranslate } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import {
  BUILT_IN_RECIPES,
  DEFAULT_RECIPE,
  FALLBACK_RECIPE,
  JOB_KINDS,
  KIND_HINTS,
  KIND_LABELS,
  MAX_INSTRUCTIONS_CHARS,
  MAX_RECIPES,
  RECIPE_HINTS,
  RECIPE_LABELS,
  STAGE_LABELS
} from '../constants'
import { useJobDialogs } from '../dialogs'
import { hasStage, isAuto, withStage } from '../recipes'
import { useJobs } from '../store'
import type { Recipe, RecipeId } from '../types'
import { ReaderSelect } from './reader-select'

const STANDARD = BUILT_IN_RECIPES.find(({ id }) => id === FALLBACK_RECIPE) ?? BUILT_IN_RECIPES[1]

export const RecipesDialog = () => {
  const areRecipesOpen = useJobDialogs((state) => state.areRecipesOpen)
  const setRecipesOpen = useJobDialogs((state) => state.setRecipesOpen)

  return (
    <Dialog open={areRecipesOpen} onOpenChange={setRecipesOpen}>
      <DialogContent className='flex h-[min(640px,86vh)] flex-col gap-0 p-0 sm:max-w-3xl'>
        <DialogHeader className='shrink-0 border-b border-line px-5 py-3.5'>
          <DialogTitle>
            <Trans>Recipes</Trans>
          </DialogTitle>
          <DialogDescription className='text-[12.5px]'>
            <Trans>The way a job takes from start to your review. Each job picks one.</Trans>
          </DialogDescription>
        </DialogHeader>
        <Recipes />
      </DialogContent>
    </Dialog>
  )
}

const Recipes = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const recipes = useJobs((state) => state.recipes)
  const setRecipes = useJobs((state) => state.setRecipes)

  const [openId, setOpenId] = useState<RecipeId>(recipes[0]?.id ?? DEFAULT_RECIPE)

  const builtIn = BUILT_IN_RECIPES.find(({ id }) => id === openId)
  const own = recipes.find(({ id }) => id === openId)
  const isFull = recipes.length >= MAX_RECIPES

  const add = (from: Recipe, name: string) => {
    if (isFull) return
    const recipe = { ...from, id: newId(), name }
    setRecipes([...recipes, recipe])
    setOpenId(recipe.id)
  }

  const handleDelete = (recipe: Recipe) => {
    const before = useJobs.getState().recipes
    setRecipes(before.filter(({ id }) => id !== recipe.id))
    setOpenId(DEFAULT_RECIPE)
    toast(t`Recipe deleted`, {
      description: t`Jobs that used it follow Standard now.`,
      action: { label: t`Undo`, onClick: () => setRecipes([...useJobs.getState().recipes, recipe]) }
    })
  }

  return (
    <div className='flex min-h-0 flex-1 max-sm:flex-col'>
      <nav
        aria-label={t`Recipes`}
        className='flex shrink-0 flex-col gap-px overflow-y-auto border-line p-2 max-sm:max-h-40 max-sm:border-b sm:w-52 sm:border-r'
      >
        {BUILT_IN_RECIPES.map(({ id }) => (
          <RecipeTab key={id} isOpen={id === openId} onOpen={() => setOpenId(id)}>
            {translate(RECIPE_LABELS[id])}
          </RecipeTab>
        ))}
        {recipes.length > 0 ? <span aria-hidden className='mx-2 my-1.5 h-px shrink-0 bg-line' /> : null}
        {recipes.map(({ id, name }) => (
          <RecipeTab key={id} isOpen={id === openId} onOpen={() => setOpenId(id)}>
            {name === '' ? <Trans>Without a name</Trans> : name}
          </RecipeTab>
        ))}
        <Button
          variant='ghost'
          size='sm'
          disabled={isFull}
          onClick={() => add(STANDARD, t`My recipe`)}
          className='mt-1 shrink-0 justify-start text-fg2'
        >
          <PlusIcon data-icon='inline-start' />
          <Trans>New recipe</Trans>
        </Button>
      </nav>
      <div className='min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-4 text-[13px]'>
        {builtIn ? (
          <div className='flex flex-col items-start gap-3'>
            <h3 className='text-[14px] font-medium text-foreground'>{translate(RECIPE_LABELS[builtIn.id])}</h3>
            <p className='text-fg2'>{translate(RECIPE_HINTS[builtIn.id])}</p>
            {isAuto(builtIn) ? (
              <dl className='flex flex-col gap-2.5'>
                {JOB_KINDS.map((kind) => (
                  <div key={kind}>
                    <dt className='text-foreground'>{translate(KIND_LABELS[kind])}</dt>
                    <dd className='text-fg2'>{translate(KIND_HINTS[kind])}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <>
                <ol className='flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11.5px] text-fg2'>
                  {builtIn.stages.map((stage) => (
                    <li key={stage} className='border-b border-line2'>
                      {translate(STAGE_LABELS[stage])}
                    </li>
                  ))}
                </ol>
                <Button
                  variant='outline'
                  size='sm'
                  disabled={isFull}
                  onClick={() => {
                    const name = translate(RECIPE_LABELS[builtIn.id])
                    add(builtIn, t`${name}, my way`)
                  }}
                >
                  <Trans>Make my own from it</Trans>
                </Button>
              </>
            )}
          </div>
        ) : own ? (
          <RecipeForm
            key={own.id}
            recipe={own}
            onChange={(next) => setRecipes(recipes.map((other) => (other.id === next.id ? next : other)))}
            onDelete={() => handleDelete(own)}
          />
        ) : null}
      </div>
    </div>
  )
}

const RecipeTab = ({ isOpen, onOpen, children }: { isOpen: boolean; onOpen: () => void; children: ReactNode }) => (
  <button
    type='button'
    autoFocus={isOpen}
    aria-current={isOpen ? 'true' : undefined}
    onClick={onOpen}
    className={cn(
      'shrink-0 truncate rounded-[3px] px-2 py-1.5 text-left text-[13px] text-fg2 focus-ring hover:bg-raise',
      isOpen && 'bg-raise text-foreground'
    )}
  >
    {children}
  </button>
)

type RecipeFormProps = { recipe: Recipe; onChange: (recipe: Recipe) => void; onDelete: () => void }

const RecipeForm = ({ recipe, onChange, onDelete }: RecipeFormProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const canFix = hasStage(recipe, 'check') || hasStage(recipe, 'review')
  return (
    <div className='flex flex-col gap-4'>
      <EditorField label={t`Name`} htmlFor='recipe-name'>
        <Input
          id='recipe-name'
          value={recipe.name}
          maxLength={60}
          onChange={(event) => onChange({ ...recipe, name: event.target.value })}
        />
      </EditorField>
      <div className='flex flex-col border-t border-line'>
        <StageRow
          label={t`Plan first`}
          hint={t`The agent writes a plan before it changes a file.`}
          checked={hasStage(recipe, 'plan')}
          onChange={(isOn) => onChange({ ...withStage(recipe, 'plan', isOn), planAsks: isOn && recipe.planAsks })}
        />
        {hasStage(recipe, 'plan') ? (
          <StageRow
            isInner
            label={t`Wait for my yes`}
            hint={t`The job stops and needs you once its plan is written.`}
            checked={recipe.planAsks}
            onChange={(planAsks) => onChange({ ...recipe, planAsks })}
          />
        ) : null}
        <StageRow
          label={t`May split the work`}
          hint={t`The agent may hand parts to sub-threads and puts them together itself.`}
          checked={recipe.splits}
          onChange={(splits) => onChange({ ...recipe, splits })}
        />
        <StageRow
          label={translate(STAGE_LABELS.check)}
          hint={t`Mood Code runs the project’s check command after the hand-in.`}
          checked={hasStage(recipe, 'check')}
          onChange={(isOn) => onChange(withStage(recipe, 'check', isOn))}
        />
        <StageRow
          label={translate(STAGE_LABELS.review)}
          hint={t`A fresh agent reads the change. It cannot write.`}
          checked={hasStage(recipe, 'review')}
          onChange={(isOn) => onChange(withStage(recipe, 'review', isOn))}
        />
        {hasStage(recipe, 'review') ? (
          <div className='flex flex-col gap-1.5 border-b border-line py-2.5 pl-5'>
            <label htmlFor='recipe-reviewer' className='text-foreground'>
              <Trans>Reviewer</Trans>
            </label>
            <ReaderSelect
              id='recipe-reviewer'
              value={recipe.reviewer}
              auto={t`As in Settings → Threads`}
              onChange={(reviewer) => onChange({ ...recipe, reviewer })}
            />
            <p className='text-[12px] text-muted-foreground'>
              <Trans>Only Claude Code, Codex and Ollama are listed: no other agent can be kept from writing.</Trans>
            </p>
          </div>
        ) : null}
        <StageRow
          label={translate(STAGE_LABELS.fix)}
          hint={t`What the check or the review finds goes back to the agent, at most twice each. Then the job needs you.`}
          disabled={!canFix}
          checked={hasStage(recipe, 'fix')}
          onChange={(isOn) => onChange(withStage(recipe, 'fix', isOn))}
        />
      </div>
      <EditorField label={t`Extra instructions`} htmlFor='recipe-instructions'>
        <Textarea
          id='recipe-instructions'
          value={recipe.instructions}
          maxLength={MAX_INSTRUCTIONS_CHARS}
          placeholder={t`Write a test for each change. Leave the changelog alone.`}
          onChange={(event) => onChange({ ...recipe, instructions: event.target.value })}
          className='max-h-60 min-h-20 text-[13px]'
        />
      </EditorField>
      <Button variant='ghost' size='sm' onClick={onDelete} className='-ml-2 w-fit text-fg2'>
        <Trash2Icon data-icon='inline-start' />
        <Trans>Delete recipe</Trans>
      </Button>
    </div>
  )
}

type StageRowProps = {
  label: string
  hint: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  isInner?: boolean
}

const StageRow = ({ label, hint, checked, onChange, disabled, isInner }: StageRowProps) => (
  <label className={cn('flex items-center gap-4 border-b border-line py-2.5', isInner && 'pl-5')}>
    <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
      <span className='text-foreground'>{label}</span>
      <span className='text-[12px] text-muted-foreground'>{hint}</span>
    </span>
    <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} aria-label={label} />
  </label>
)
