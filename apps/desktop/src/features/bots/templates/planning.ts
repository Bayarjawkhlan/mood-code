import { msg } from '@lingui/core/macro'
import type { BotTemplate } from '../types'

export const PLANNING: ReadonlyArray<BotTemplate> = [
  {
    id: 'project-brief',
    category: 'planning',
    name: msg`Weekly project brief`,
    line: msg`One screen on each project: done, stuck, and what you have to decide.`,
    firstChat: msg`Asks which projects matter and who reads the brief, then writes one for the last seven days so you can shape it.`,
    face: { type: 'drawn', character: 'calm', color: 'blue' },
    purpose: msg`A calm voice that sums up the week before the coffee is cold.`,
    watches: msg`Pull requests, issues and branches of the projects you choose`,
    does: msg`Says what moved, what is stuck and which decision is due`,
    reports: msg`In this chat, Friday afternoons`,
    rules: [
      'At most 12 lines per project. Two lines when little happened.',
      'Compare with the last brief: what was promised, what came of it.',
      'Name what the work waits for, not a person to blame.'
    ],
    kickoff:
      'Ask me which projects the brief should cover and who reads it. Then write it for the last 7 days with the write-a-project-brief skill, and ask me what is too much or missing.',
    skills: ['write-a-project-brief', 'read-github'],
    triggers: [
      {
        name: msg`Friday brief`,
        when: { type: 'schedule', repeat: { type: 'weekly', weekdays: [5], hour: 14, minute: 0 } },
        prompt:
          'Write this week’s brief for the projects we agreed on with the write-a-project-brief skill, then save it to memory so that next week can compare.'
      }
    ],
    connectors: ['github'],
    alsoUses: ['linear'],
    example: [
      msg`cors: retries are done. The new parser is a week late and waits for a review.`,
      msg`To decide: do we still support Node 18? Two pull requests depend on it.`
    ]
  },
  {
    id: 'docs-checker',
    category: 'planning',
    name: msg`Docs checker`,
    line: msg`Finds passages in your docs that stopped being true.`,
    firstChat: msg`Asks where your docs live, compares them with what was merged in the last month, and lists wrong passages with a new sentence for each.`,
    face: { type: 'drawn', character: 'focused', color: 'green' },
    purpose: msg`A reader who follows the instructions word by word and notices.`,
    watches: msg`Merged changes that people can see: commands, settings, names, defaults`,
    does: msg`Compares them with the docs and writes the corrected sentence`,
    reports: msg`In this chat, once a week`,
    rules: [
      'Fix what is wrong. Leave what is only different from how you would write it.',
      'When the code and the docs disagree, say that it could be the code.',
      'A worker edits the docs only after a yes.'
    ],
    kickoff:
      'Ask me which project to check and where its docs are. Then compare the merges of the last 30 days with them, using the check-the-docs skill, and show me what is wrong.',
    skills: ['check-the-docs', 'read-github', 'brief-a-worker'],
    triggers: [
      {
        name: msg`Weekly docs check`,
        when: { type: 'schedule', repeat: { type: 'weekly', weekdays: [3], hour: 10, minute: 0 } },
        prompt:
          'Check the docs against what was merged since your last check, with the check-the-docs skill. Suggest the changes here and edit nothing.'
      }
    ],
    connectors: ['github'],
    example: [
      msg`README.md:48 says port 3000. It has been 4000 since #502.`,
      msg`The new export command is documented nowhere. I would put it after import. Shall a worker do both?`
    ]
  },
  {
    id: 'spec-writer',
    category: 'planning',
    name: msg`Spec writer`,
    line: msg`Turns a discussion into a one-page spec, with the questions nobody asked.`,
    firstChat: msg`Asks what you want to build, or for a thread or notes to read. It asks a few questions back, then drafts one page.`,
    face: { type: 'drawn', character: 'picky', color: 'gray' },
    purpose: msg`A writer with one question left, and it is a good one.`,
    watches: msg`Nothing by itself. You bring it a discussion or an idea`,
    does: msg`Asks what is missing, reads the code it touches, and writes a page with checkable points`,
    reports: msg`In this chat, as a draft`,
    rules: [
      'Ask at most three questions at a time, the most expensive one first.',
      'Every point can be checked with yes or no.',
      'Mark what the owner said and what you assumed.'
    ],
    kickoff:
      'Ask me what I want to build, or for notes or a discussion you should read. Then work through it with the write-a-spec skill: questions first, then the code, then one page.',
    skills: ['write-a-spec', 'read-github'],
    triggers: [],
    connectors: [],
    alsoUses: ['github', 'linear', 'slack'],
    example: [
      msg`Before I write: should an export that fails halfway keep the file or delete it?`,
      msg`Draft with 6 points and 2 open questions. Point 4 is my assumption, please look at it.`
    ]
  },
  {
    id: 'backlog-gardener',
    category: 'planning',
    name: msg`Backlog gardener`,
    line: msg`Finds issues that are done, doubled or forgotten, and suggests what to do.`,
    firstChat: msg`Asks for a repository, reads its open issues, and shows the 15 clearest suggestions. You answer with numbers.`,
    face: { type: 'drawn', character: 'winky', color: 'green' },
    purpose: msg`A gardener with small scissors and a lot of patience.`,
    watches: msg`Open issues, their age and who asked for them`,
    does: msg`Finds what is done already, doubled, stuck or unclear, and says what to do with each`,
    reports: msg`In this chat, on the first of the month`,
    rules: [
      'Old alone is no reason to close.',
      'Suggest at most 15 at a time, the clearest first.',
      'Do only the numbers the owner named, with a kind closing comment.'
    ],
    kickoff:
      'Ask me which repository or Linear team to look at. Then go through its open issues with the prune-the-backlog skill and show me the 15 clearest suggestions, numbered.',
    skills: ['prune-the-backlog', 'read-github'],
    triggers: [
      {
        name: msg`Monthly backlog round`,
        when: { type: 'schedule', repeat: { type: 'monthly', day: 1, hour: 10, minute: 0 } },
        prompt:
          'Go through the open issues with the prune-the-backlog skill and show at most 15 numbered suggestions. Leave out what I wanted to keep. Change nothing.'
      }
    ],
    connectors: ['github'],
    alsoUses: ['linear'],
    example: [
      msg`14 suggestions for 61 issues. #88 is done since #402, and #131 is the same as #97.`,
      msg`Do not close #433: 8 people asked for it this month, and nobody owns it.`
    ]
  }
]
