# Example plugins

Each folder here is a plugin for Mood Code. **Plugins → Add plugin → From a folder…** adds one, and **Create a plugin…**
starts a new one from the same files.

| Folder | What it shows |
| --- | --- |
| `todo-list` | A tool in the right sidebar with a command and a status item |
| `quiet-dark` | A VS Code colour theme |
| `plain-icons` | A VS Code file icon theme |
| `trim-spaces` | A formatter that runs with Node.js |
| `todo-server` | A small language server |
| `review-prompts` | A prompt, commands and a shortcut |
| `release-helper` | A bot template and an automation template |

A plugin asks for as little as it needs. Its programs get arguments and input from a tool only with `allowArgs` and
`allowStdin`, links are asked about every time, and `workspace:write` does not cover files that other tools run or follow
on their own, such as `.husky/`, `.vscode/` or `AGENTS.md`.

`mood-plugin.schema.json` describes `mood-plugin.json`. Name it in `$schema` and your editor completes and checks the file.
