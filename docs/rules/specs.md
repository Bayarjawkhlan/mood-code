# Specs and decisions

## Where things go

- `docs/rules/` and each app's `docs/rules/`: how the code is written now. Architecture and conventions only, never a
  feature description.
- `docs/knowledge/` and each app's `docs/knowledge/`: how an area works today.
- `docs/adr/`: one short record per hard-to-reverse decision: the context, the decision, why, and what it costs. One
  number sequence for the whole repo.
- `docs/specs/`: plans for a change that is proposed or in progress, by scope:

  | Folder                     | For                              |
  | -------------------------- | -------------------------------- |
  | `docs/specs/_root/`        | Work that spans apps             |
  | `docs/specs/desktop/`      | The desktop app, both sides      |
  | `docs/specs/desktop/ui/`   | Desktop frontend only            |
  | `docs/specs/desktop/rust/` | Desktop backend only             |
  | `docs/specs/native/`       | The phone app only               |
  | `docs/specs/web/`          | The website only                 |

- `docs/PRD.md`: what the product does and is meant to do. Update it when a feature lands or changes.
- Nowhere else: no specs in tool folders (`.claude/`, `.agents/`), the repo root or a temp folder.

## Naming

- `NNNN-kebab-case-title.md`, numbered per folder, starting at `0001`. A spec with supporting files becomes a folder
  `NNNN-title/index.md`.
- Every spec and ADR starts with a title, a date (`YYYY-MM-DD`) and a status: `Proposed`, `Accepted`, `Implemented` or
  `Superseded`. The `/architect` skill's `spec-template.md` fits most specs.

## Lifecycle

- Check for an existing spec on the topic before writing a new one; update it instead of duplicating.
- When the work lands, set the status to `Implemented`. When a later spec or ADR replaces one, mark the old one
  `Superseded` with a link; never delete it.
