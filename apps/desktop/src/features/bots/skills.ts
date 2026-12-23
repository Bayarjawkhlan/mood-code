import { botHandle } from './views'

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

const FILE = /^skills\/([^/]+)\/SKILL\.md$/

export const skillFileName = (skill: string) => `skills/${skill}/SKILL.md`

export const skillOfFile = (file: string) => FILE.exec(file)?.[1] ?? null

// A JSON string is also a YAML one, so a colon or a quote in the description cannot break the lines at the top.
export const newSkillText = (name: string, description: string) =>
  `---\nname: ${name}\ndescription: ${JSON.stringify(description.split(/\s+/).join(' ').trim())}\n---\n\n# ${name}\n\n1. \n`

// An agent's skill can have a name with capitals or spaces; a bot's skill is named by its folder.
export const botSkillName = (name: string) => botHandle(name)
