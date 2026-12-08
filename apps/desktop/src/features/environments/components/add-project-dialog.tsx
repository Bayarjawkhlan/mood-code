import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Spinner } from '@/components/ui/spinner'
import { pickLocalProjectFolder } from '@/features/workspace/utils'
import type { Environment } from '@/lib/ipc'
import { ChevronRightIcon, CornerLeftUpIcon, FolderIcon, LaptopIcon, MonitorIcon } from 'lucide-react'
import { useAddProject, useEnvironments } from '../store'
import type { FolderListing } from '../utils'
import { addRemoteProject, isConnected, listRemoteFolders, statusLabel } from '../utils'

type Browse = { environment: Environment; path: string; listing: FolderListing | null; error: string | null }

const childPath = (path: string, name: string) => (path === '' ? name : `${path}/${name}`)

const parentPath = (path: string) => path.split('/').slice(0, -1).join('/')

const EnvironmentChoice = ({ onBrowse }: { onBrowse: (environment: Environment) => void }) => {
  const environments = useEnvironments((state) => state.environments)
  const finish = useAddProject((state) => state.finish)

  const handleThisMac = async () => {
    finish(await pickLocalProjectFolder())
  }

  return (
    <ul className='flex flex-col overflow-hidden rounded-md border text-[13px]'>
      <li>
        <button
          type='button'
          onClick={() => void handleThisMac()}
          className='flex w-full items-center gap-3 px-3 py-2 text-left focus-ring hover:bg-accent'
        >
          <MonitorIcon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
          <span className='flex-1 text-foreground'>
            <Trans>This Mac</Trans>
          </span>
          <ChevronRightIcon aria-hidden className='size-4 text-muted-foreground' />
        </button>
      </li>
      {environments.map((environment) => (
        <li key={environment.id} className='border-t'>
          <button
            type='button'
            disabled={!isConnected(environment.status)}
            onClick={() => onBrowse(environment)}
            className='flex w-full items-center gap-3 px-3 py-2 text-left focus-ring enabled:hover:bg-accent disabled:opacity-50'
          >
            <LaptopIcon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
            <span className='flex-1 truncate text-foreground'>{environment.name}</span>
            {isConnected(environment.status) ? (
              <ChevronRightIcon aria-hidden className='size-4 text-muted-foreground' />
            ) : (
              <span className='text-xs text-muted-foreground'>{statusLabel(environment.status)}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

const FolderList = ({ browse, onOpen }: { browse: Browse; onOpen: (path: string) => void }) => {
  if (browse.error) {
    return (
      <p role='alert' className='text-xs text-destructive'>
        {browse.error}
      </p>
    )
  }
  if (!browse.listing) {
    return (
      <div className='flex h-64 items-center justify-center'>
        <Spinner />
      </div>
    )
  }
  const { path, folders } = browse.listing
  return (
    <ScrollArea className='h-64 rounded-md border'>
      <ul className='flex flex-col text-[13px]'>
        {path === '' ? null : (
          <li>
            <button
              type='button'
              onClick={() => onOpen(parentPath(path))}
              className='flex w-full items-center gap-2 px-3 py-1.5 text-left text-muted-foreground focus-ring hover:bg-accent'
            >
              <CornerLeftUpIcon aria-hidden className='size-4 shrink-0' />
              ..
            </button>
          </li>
        )}
        {folders.map((name) => (
          <li key={name}>
            <button
              type='button'
              onClick={() => onOpen(childPath(path, name))}
              className='flex w-full items-center gap-2 px-3 py-1.5 text-left focus-ring hover:bg-accent'
            >
              <FolderIcon aria-hidden className='size-4 shrink-0 text-muted-foreground' />
              <span className='truncate text-foreground'>{name}</span>
            </button>
          </li>
        ))}
        {folders.length === 0 ? (
          <li className='px-3 py-1.5 text-muted-foreground'>
            <Trans>No folders here.</Trans>
          </li>
        ) : null}
      </ul>
    </ScrollArea>
  )
}

export const AddProjectDialog = () => {
  const { t } = useLingui()
  const isAsking = useAddProject((state) => state.resolve !== null)
  const finish = useAddProject((state) => state.finish)

  const [browse, setBrowse] = useState<Browse | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)

  const environmentId = browse?.environment.id
  const path = browse?.path

  useEffect(() => {
    if (environmentId === undefined || path === undefined) return
    let isCurrent = true
    void listRemoteFolders(environmentId, path).then((listed) => {
      if (!isCurrent) return
      setBrowse((current) =>
        current
          ? typeof listed === 'string'
            ? { ...current, listing: null, error: listed }
            : { ...current, listing: listed, error: null }
          : current
      )
    })
    return () => {
      isCurrent = false
    }
  }, [environmentId, path])

  const handleOpenChange = (open: boolean) => {
    if (open) return
    setBrowse(null)
    setAddError(null)
    finish(null)
  }

  const handleBrowse = (environment: Environment) => {
    setAddError(null)
    setBrowse({ environment, path: '', listing: null, error: null })
  }

  const handleOpen = (next: string) => {
    setAddError(null)
    setBrowse((current) => (current ? { ...current, path: next, listing: null, error: null } : current))
  }

  const handleAdd = async () => {
    if (!browse?.listing) return
    setIsAdding(true)
    const added = await addRemoteProject(browse.environment.id, browse.listing.path)
    setIsAdding(false)
    if (typeof added === 'string') {
      setAddError(added)
      return
    }
    setBrowse(null)
    finish(added)
  }

  const shownPath = browse?.listing
    ? browse.listing.path === ''
      ? browse.listing.home
      : `${browse.listing.home}/${browse.listing.path}`
    : ''
  const name = browse?.environment.name ?? ''
  return (
    <Dialog open={isAsking} onOpenChange={handleOpenChange}>
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{browse ? <Trans>Add a project on {name}</Trans> : <Trans>Add project</Trans>}</DialogTitle>
          <DialogDescription className='truncate'>
            {browse ? shownPath || t`Reading folders…` : <Trans>Which computer is the folder on?</Trans>}
          </DialogDescription>
        </DialogHeader>
        {browse ? <FolderList browse={browse} onOpen={handleOpen} /> : <EnvironmentChoice onBrowse={handleBrowse} />}
        {addError ? (
          <p role='alert' className='text-xs text-destructive'>
            {addError}
          </p>
        ) : null}
        <DialogFooter>
          {browse ? (
            <>
              <Button variant='outline' onClick={() => setBrowse(null)}>
                <Trans>Back</Trans>
              </Button>
              <Button
                disabled={!browse.listing || browse.listing.path === '' || isAdding}
                onClick={() => void handleAdd()}
              >
                {isAdding ? <Spinner /> : null}
                <Trans>Add this folder</Trans>
              </Button>
            </>
          ) : (
            <Button variant='outline' onClick={() => handleOpenChange(false)}>
              <Trans>Cancel</Trans>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
