import { botHandle } from './handles'

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

const FILE = /^skills\/([^/]+)\/SKILL\.md$/

export const skillFileName = (skill: string) => `skills/${skill}/SKILL.md`

export const skillOfFile = (file: string) => FILE.exec(file)?.[1] ?? null

export const SKILLS_MAX = 30

// A folded YAML block takes colons, quotes and backslashes as they are; Rust refuses a description in escapes.
export const newSkillText = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: >-\n  ${description.split(/\s+/).join(' ').trim()}\n---\n\n# ${name}\n\n1. \n`

// An agent's skill can have a name with capitals or spaces; a bot's skill is named by its folder.
export const botSkillName = (name: string) => botHandle(name)
