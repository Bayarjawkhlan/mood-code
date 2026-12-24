// The same rule as in src-tauri/src/connections/linear/mod.rs. A saved job is checked again, because a file can be
// changed and the link and the key go into prompts and pull requests.
const ISSUE_URL =
  /^https:\/\/linear\.app\/([A-Za-z0-9_-]{1,64})\/issue\/([A-Z0-9]{1,16}-[1-9][0-9]{0,8})(?:\/[A-Za-z0-9%._~-]*)?$/

export const linearRef = (url: string) => {
  const [, workspace, key] = ISSUE_URL.exec(url) ?? []
  return workspace === undefined || key === undefined ? null : { workspace: workspace.toLowerCase(), key }
}
