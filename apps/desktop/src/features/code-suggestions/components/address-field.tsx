import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { SuggestionProvider } from '@/lib/ipc'
import { PROVIDERS } from '../constants'
import { readAddress } from '../setup'
import type { ReadAddress } from '../setup'

type AddressFieldProps = {
  id: string
  provider: SuggestionProvider
  address: string
  onChange: (address: string) => void
}

const AddressProblem = ({ why }: { why: Extract<ReadAddress, { type: 'refused' }>['why'] }) => {
  switch (why) {
    case 'notWeb':
      return <Trans>This is not a web address. It starts with https://.</Trans>
    case 'hasPassword':
      return <Trans>Leave the user name and password out of the address, and save the key below instead.</Trans>
    case 'unprotected':
      return <Trans>Your code would travel unprotected. Use an address that starts with https://.</Trans>
  }
}

export const AddressField = ({ id, provider, address, onChange }: AddressFieldProps) => {
  const [text, setText] = useState(address)

  const read = readAddress(text)

  const handleCommit = () => {
    if (read.type === 'refused') return
    const next = read.type === 'address' ? read.address : ''
    setText(next)
    if (next !== address) onChange(next)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) handleCommit()
  }

  return (
    <div className='flex flex-col gap-1.5'>
      <Label htmlFor={id} className='text-[13px]'>
        <Trans>Address</Trans>
      </Label>
      <Input
        id={id}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={handleCommit}
        onKeyDown={handleKeyDown}
        placeholder={PROVIDERS[provider].addressExample ?? undefined}
        aria-invalid={read.type === 'refused'}
        aria-describedby={read.type === 'refused' ? `${id}-problem` : undefined}
        inputMode='url'
        autoComplete='off'
        spellCheck={false}
        className='font-mono md:text-[13px]'
      />
      {read.type === 'refused' ? (
        <p id={`${id}-problem`} className='text-xs leading-5 text-pretty text-muted-foreground'>
          <AddressProblem why={read.why} />
        </p>
      ) : null}
    </div>
  )
}
