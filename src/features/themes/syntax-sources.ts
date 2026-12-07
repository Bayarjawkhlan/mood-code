import darkModern from '../../../scripts/themes/source/vscode/dark_modern.json?raw'
import darkPlus from '../../../scripts/themes/source/vscode/dark_plus.json?raw'
import darkVs from '../../../scripts/themes/source/vscode/dark_vs.json?raw'
import lightModern from '../../../scripts/themes/source/vscode/light_modern.json?raw'
import lightPlus from '../../../scripts/themes/source/vscode/light_plus.json?raw'
import lightVs from '../../../scripts/themes/source/vscode/light_vs.json?raw'

// The files scripts/themes/generate.ts gives T3 Code palettes for code colours, loaded only when one is imported.
export const SYNTAX_FILES: Readonly<Record<string, string>> = {
  'vscode/dark_modern.json': darkModern,
  'vscode/dark_plus.json': darkPlus,
  'vscode/dark_vs.json': darkVs,
  'vscode/light_modern.json': lightModern,
  'vscode/light_plus.json': lightPlus,
  'vscode/light_vs.json': lightVs
}
