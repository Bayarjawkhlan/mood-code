import { BoxIcon } from 'lucide-react'

type SkillChipProps = { name: string }

export const SkillChip = ({ name }: SkillChipProps) => (
  <span className="inline-flex items-center gap-[3px] rounded-[5px] bg-ring/14 px-[5px] align-baseline font-medium text-ring">
    <BoxIcon className="size-3 shrink-0" />
    {name}
  </span>
)
