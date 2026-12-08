import { createElement } from 'react'
import type { ScriptIconId } from '../types'
import { scriptIcon } from '../utils'

type ScriptIconProps = { id: ScriptIconId; className?: string }

export const ScriptIcon = ({ id, className }: ScriptIconProps) => createElement(scriptIcon(id), { className })
