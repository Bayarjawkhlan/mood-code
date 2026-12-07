const ESC = '\u001b'
const BOLD = `${ESC}[1m`
const RESET = `${ESC}[0m`
const GREEN = `${ESC}[32m`
const BLUE = `${ESC}[34m`
const CYAN = `${ESC}[36m`
const RED = `${ESC}[31m`
const YELLOW = `${ESC}[33m`
const GREY = `${ESC}[90m`

export type MockShell = { greet: () => string; input: (data: string) => string }

export function createMockShell(project: string): MockShell {
  let line = ''
  const prompt = () => `${GREEN}me@studio${RESET} ${BLUE}${project}${RESET} ${GREY}(main)${RESET} % `

  const run = (command: string): string => {
    const [name = '', ...args] = command.trim().split(/\s+/)
    switch (name) {
      case '':
        return ''
      case 'ls':
        return `${BLUE}${BOLD}apps${RESET}      ${BLUE}${BOLD}docs${RESET}      ${BLUE}${BOLD}packages${RESET}  AGENTS.md  CLAUDE.md  package.json  pnpm-lock.yaml\r\n`
      case 'pwd':
        return `/Users/me/Documents/projects/${project}\r\n`
      case 'echo':
        return `${args.join(' ')}\r\n`
      case 'date':
        return `${new Date().toString()}\r\n`
      case 'clear':
        return `${ESC}[2J${ESC}[H`
      case 'git':
        if (args[0] === 'status')
          return (
            'On branch main\r\nYour branch is ahead of \'origin/main\' by 2 commits.\r\n\r\nChanges not staged for commit:\r\n' +
            `\t${RED}modified:   apps/desktop/src/lib/ipc.ts${RESET}\r\n\t${RED}modified:   docs/PRD.md${RESET}\r\n\r\n`
          )
        if (args[0] === 'log')
          return `${YELLOW}0ddcb3b${RESET} feat(protocol): TypeScript client with MCR1 crypto\r\n${YELLOW}24adfef${RESET} feat(protocol): MCR1 handshake and cipher\r\n`
        return `git: '${args[0] ?? ''}' is not a git command in this demo.\r\n`
      case 'pnpm':
        return (
          `${GREY}> mood-code@0.1.0 ${args.join(' ')}${RESET}\r\n\r\n` +
          ` ${GREEN}✓${RESET} packages/protocol ${GREY}(24 tests)${RESET} 812ms\r\n` +
          ` ${GREEN}✓${RESET} apps/desktop ${GREY}(318 tests)${RESET} 4.2s\r\n\r\n` +
          ` ${BOLD}Test Files${RESET}  ${GREEN}41 passed${RESET} (41)\r\n`
        )
      case 'help':
        return `${CYAN}Demo shell.${RESET} Try ls, pwd, git status, git log, pnpm test, date, clear.\r\n`
      default:
        return `zsh: command not found: ${name}\r\n`
    }
  }

  return {
    greet: () => `${GREY}Last login: ${new Date().toDateString()} on ttys004${RESET}\r\n${prompt()}`,
    input(data) {
      let out = ''
      for (const char of data.replace(/\u001b\[[0-9;]*[A-Za-z~]|\u001b/g, '')) {
        if (char === '\r' || char === '\n') {
          out += `\r\n${run(line)}${prompt()}`
          line = ''
        } else if (char === '\u007f') {
          if (line.length > 0) {
            line = line.slice(0, -1)
            out += '\b \b'
          }
        } else if (char === '\u0003') {
          out += `^C\r\n${prompt()}`
          line = ''
        } else if (char === '\t') {
          continue
        } else if (char >= ' ') {
          line += char
          out += char
        }
      }
      return out
    }
  }
}
