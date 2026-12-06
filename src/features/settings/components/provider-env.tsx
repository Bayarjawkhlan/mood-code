import { LockIcon, LockOpenIcon, PlusIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Toggle } from '@/components/ui/toggle'
import { useProviders } from '@/features/models/store'
import { errorMessage } from '@/features/models/utils'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ProviderInstance } from '@/lib/ipc'

import { DetailSection } from './detail-section'

// An empty secret value under `savedSecretName` keeps the keychain value; a renamed or new row has none to keep.
type EnvRow = { key: string; name: string; value: string; secret: boolean; savedSecretName: string | null }

type ProviderEnvProps = { instance: ProviderInstance }

const rowsOf = (instance: ProviderInstance): Array<EnvRow> =>
  instance.env.map((variable) => ({
    key: crypto.randomUUID(),
    name: variable.name,
    value: variable.value ?? '',
    secret: variable.secret,
    savedSecretName: variable.secret ? variable.name : null
  }))

const keepsSavedSecret = (row: EnvRow) => row.secret && row.value === '' && row.savedSecretName === row.name.trim()

export const ProviderEnv = ({ instance }: ProviderEnvProps) => {
  const setEnv = useProviders((state) => state.setEnv)

  const [rows, setRows] = useState(() => rowsOf(instance))
  const [isDirty, setIsDirty] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [shownEnv, setShownEnv] = useState(instance.env)

  if (shownEnv !== instance.env && !isDirty) {
    setShownEnv(instance.env)
    setRows(rowsOf(instance))
  }

  const change = (key: string, patch: Partial<EnvRow>) => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)))
    setIsDirty(true)
  }

  const handleAdd = () => {
    setRows((current) => [
      ...current,
      { key: crypto.randomUUID(), name: '', value: '', secret: false, savedSecretName: null }
    ])
    setIsDirty(true)
  }

  const handleRemove = (key: string) => {
    setRows((current) => current.filter((row) => row.key !== key))
    setIsDirty(true)
  }

  const handleSave = async () => {
    setIsSaving(true)
    try {
      await setEnv(
        instance.id,
        rows
          .filter((row) => row.name.trim() !== '')
          .map((row) => ({
            name: row.name.trim(),
            value: keepsSavedSecret(row) ? null : row.value,
            secret: row.secret
          }))
      )
      toast.success('Environment saved')
      setIsDirty(false)
    } catch (error) {
      toast.error('Could not save the environment', { description: errorMessage(error) })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <DetailSection
      title="Environment variables"
      action={
        isDirty ? (
          <span className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              disabled={isSaving}
              onClick={() => {
                setRows(rowsOf(instance))
                setIsDirty(false)
              }}
              className="text-[13px] text-muted-foreground"
            >
              Discard
            </Button>
            <Button size="sm" disabled={isSaving} onClick={() => void handleSave()}>
              Save
            </Button>
          </span>
        ) : null
      }
    >
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          None. Variables are set for every run of this instance; secret ones are kept in the macOS keychain.
        </p>
      ) : (
        rows.map((row) => (
          <div key={row.key} className="flex items-center gap-1.5 px-3 py-2">
            <Input
              value={row.name}
              aria-label="Name"
              placeholder="NAME"
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => change(row.key, { name: event.target.value })}
              className="h-8 w-48 font-mono md:text-[13px]"
            />
            <Input
              value={row.value}
              aria-label={`Value of ${row.name || 'the variable'}`}
              type={row.secret ? 'password' : 'text'}
              placeholder={keepsSavedSecret(row) ? 'Saved in the keychain' : 'value'}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => change(row.key, { value: event.target.value })}
              className="h-8 min-w-0 flex-1 font-mono md:text-[13px]"
            />
            <IconTooltip label={row.secret ? 'Secret: kept in the keychain' : 'Not secret: kept in the settings file'}>
              <Toggle
                size="sm"
                pressed={row.secret}
                aria-label="Secret"
                onPressedChange={(secret) => change(row.key, { secret })}
                className="text-muted-foreground"
              >
                {row.secret ? <LockIcon /> : <LockOpenIcon />}
              </Toggle>
            </IconTooltip>
            <IconTooltip label="Remove">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Remove ${row.name || 'variable'}`}
                onClick={() => handleRemove(row.key)}
                className="text-muted-foreground hover:text-destructive"
              >
                <XIcon />
              </Button>
            </IconTooltip>
          </div>
        ))
      )}
      <div className="px-2 py-1.5">
        <Button variant="ghost" size="sm" onClick={handleAdd} className="text-[13px] text-muted-foreground">
          <PlusIcon data-icon="inline-start" />
          Add variable
        </Button>
      </div>
    </DetailSection>
  )
}
