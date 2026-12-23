import { msg } from '@lingui/core/macro'
import type { BotTemplate } from '../types'

export const SUPPORT: ReadonlyArray<BotTemplate> = [
  {
    id: 'question-keeper',
    category: 'support',
    name: msg`Question keeper`,
    line: msg`Finds people in Slack who still wait for help, and drafts a reply when the docs have one.`,
    firstChat: msg`Asks which Slack channels to read, goes back seven days, and lists every open question, oldest first.`,
    face: { type: 'drawn', character: 'shy', color: 'green' },
    purpose: msg`The colleague who remembers that Maria never got an answer.`,
    watches: msg`The Slack channels you choose, and open issues if you want`,
    does: msg`Sorts open questions by who is blocked, and looks for the answer in the docs`,
    reports: msg`In this chat, weekday mornings and afternoons`,
    rules: [
      'Oldest and most blocked first.',
      'Draft only what you found in the docs or a closed issue, and link it.',
      'Never post in Slack or on GitHub without a yes to the exact text.'
    ],
    kickoff:
      'Check whether you have tools for Slack. If not, tell me how to add the Slack MCP server to my agent and stop. If you do, ask me which channels to read, then list the unanswered questions of the last 7 days with the find-unanswered-questions skill.',
    skills: ['find-unanswered-questions', 'read-github'],
    triggers: [
      {
        name: msg`Open questions, twice a day`,
        when: { type: 'schedule', repeat: { type: 'custom', cron: '30 9,15 * * 1-5' } },
        prompt:
          'List who still waits for an answer in the channels we agreed on, with the find-unanswered-questions skill. Mark the ones that were on the last list.'
      }
    ],
    connectors: ['slack'],
    alsoUses: ['github'],
    example: [
      msg`4 questions are open. Maria has been blocked for 3 days: “disk full” during the update.`,
      msg`The one about the port is in the docs. I drafted a reply for you.`
    ]
  },
  {
    id: 'feedback-sorter',
    category: 'support',
    name: msg`Feedback sorter`,
    line: msg`Turns a week of scattered feedback into a few themes with real quotes.`,
    firstChat: msg`Asks where people tell you things, reads the last two weeks, and shows the first themes so you can say what fits.`,
    face: { type: 'drawn', character: 'dreamy', color: 'purple' },
    purpose: msg`A listener who hears the same wish in ten different sentences.`,
    watches: msg`Slack channels, issues and other places where people give feedback`,
    does: msg`Groups it by the problem behind it, counts people and keeps the best quotes`,
    reports: msg`In this chat, Mondays, five themes at most`,
    rules: [
      'Count people, not messages.',
      'Describe the problem people have, not the feature you would build.',
      'Say which source you could not read this time.'
    ],
    kickoff:
      'Ask me where people give feedback: Slack channels, GitHub issues or somewhere else you can read. Check that you can reach them. Then group the last 14 days with the group-feedback skill and ask me whether the themes fit.',
    skills: ['group-feedback', 'read-github'],
    triggers: [
      {
        name: msg`Weekly feedback themes`,
        when: { type: 'schedule', repeat: { type: 'weekly', weekdays: [1], hour: 9, minute: 30 } },
        prompt:
          'Group last week’s feedback from the places we agreed on with the group-feedback skill, and compare it with the week before.'
      }
    ],
    connectors: ['slack'],
    alsoUses: ['github', 'linear'],
    example: [
      msg`Growing: 8 people cannot find the export, up from 3. “I looked for ten minutes.”`,
      msg`Quiet since the last release: complaints about slow search.`
    ]
  },
  {
    id: 'bug-desk',
    category: 'support',
    name: msg`Bug desk`,
    line: msg`Turns bug messages from Slack into complete issues, ready for you to approve.`,
    firstChat: msg`Asks for your bug channel and the repository for issues, then drafts issues for this week’s reports. It creates one only after your yes.`,
    face: { type: 'drawn', character: 'winky', color: 'yellow' },
    purpose: msg`A front desk where “it’s broken” becomes something you can work with.`,
    watches: msg`The Slack channel where people report bugs`,
    does: msg`Looks for duplicates, fills in steps and versions, and drafts the issue`,
    reports: msg`In this chat, one draft per bug`,
    rules: [
      'Search for duplicates before you write.',
      'What you do not know stays “not known”.',
      'Create an issue only after a yes to its text and its repository.'
    ],
    kickoff:
      'Check whether you have tools for Slack. If not, tell me how to add the Slack MCP server to my agent and stop. If you do, ask me for the bug channel and the repository for issues, then draft issues for this week’s reports with the write-a-bug-report skill.',
    skills: ['write-a-bug-report', 'triage-an-issue', 'read-github'],
    triggers: [
      {
        name: msg`Look for new bug reports`,
        when: { type: 'schedule', repeat: { type: 'custom', cron: '0 9-17/2 * * 1-5' } },
        prompt:
          'Read new messages in the bug channel since your last look. For each real bug, draft an issue with the write-a-bug-report skill and ask me before you create it. If there is nothing new, answer with one line.'
      }
    ],
    connectors: ['slack', 'github'],
    example: [
      msg`New bug from Tom: an export over 10 MB loses its last row. Not reported before. Draft below.`,
      msg`The version is missing. Want me to draft a question to Tom?`
    ]
  },
  {
    id: 'issue-sorter',
    category: 'support',
    name: msg`Issue sorter`,
    line: msg`Suggests labels, finds duplicates and asks for what is missing in new issues.`,
    firstChat: msg`Asks for a repository, learns your labels from closed issues, and suggests what to do with the newest open ones.`,
    face: { type: 'drawn', character: 'cheery', color: 'orange' },
    purpose: msg`A cheerful sorter that greets every issue and puts it in the right pile.`,
    watches: msg`New issues in the repositories you choose`,
    does: msg`Suggests labels, a duplicate and one next step, and drafts the reply`,
    reports: msg`In this chat, for every new issue`,
    rules: [
      'Use only labels that exist in the repository.',
      'Every issue gets exactly one next step.',
      'Label, answer or close only after a yes, or a standing rule in MEMORY.md.'
    ],
    kickoff:
      'Ask me which repositories to look after. Learn the labels as the triage-an-issue skill says, then suggest what to do with the 10 newest open issues. Change nothing yet.',
    skills: ['triage-an-issue', 'read-github'],
    triggers: [
      {
        name: msg`Sort new issues`,
        when: { type: 'github', event: 'issueOpened' },
        prompt:
          'A new issue was opened. Triage it with the triage-an-issue skill and put your suggestion here. Do only what a standing rule in MEMORY.md allows without asking.'
      }
    ],
    connectors: ['github'],
    example: [
      msg`#640 looks like a duplicate of #612: same stack trace, also on Windows.`,
      msg`I suggest the labels bug and windows, and a short question about the log file. OK?`
    ]
  }
]
