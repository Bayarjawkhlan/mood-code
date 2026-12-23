import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { reopenAs } from '../buffers'
import { READ_ONLY_ENCODINGS } from '../constants'

export const EncodingItems = ({ path }: { path: string }) =>
  READ_ONLY_ENCODINGS.map(({ id, label }) => (
    <DropdownMenuItem key={id} onSelect={() => reopenAs(path, id)}>
      {label}
    </DropdownMenuItem>
  ))
