# Frontend conventions

## Functions

- `function Page()` only for the page component in a route file. Arrow functions everywhere else.
- Vendored shadcn code keeps its `function` declarations.

## Component order

Keep this order, with a blank line between groups:

1. Router hooks (`useNavigate`, `Route.useParams`).
2. Store selectors (`useWorkspace((state) => …)`): one selector per value, never the whole store, so a component
   re-renders only when its slice changes. The settings dialog is the one exception.
3. Refs and local state.
4. Effects (only to sync with something outside React: the DOM, IPC listeners, CodeMirror).
5. Handlers (`handleX`).
6. Early returns.
7. Derived values, then the JSX.

## Naming

- Files are kebab-case (`session-view.tsx`); components are PascalCase; named exports only.
- A callback defined in the component is `handleX`; a callback received through props is `onX`.

## Styling

- Tailwind utilities with the semantic tokens (`bg-background`, `text-muted-foreground`, `bg-sidebar-accent`,
  `text-git-modified`). No raw colours except status hues, project avatar hues and agent brand colours.
- `cn()` from `@/lib/utils` for conditional classes; CVA for reusable variants.
- Reusable small utilities go in `globals.css` as `@utility` (see `icon-action`), not as copy-pasted class strings.
- Prefer a shadcn component over a hand-rolled primitive.

## IPC

- Call Rust only through `ipc` in `src/lib/ipc.ts`. Types there mirror the Rust structs (camelCase on the wire); when
  a Rust command or event changes, change its type in `ipc.ts` in the same commit.
- Show user-facing failures with `toast.error` from `sonner`; log developer-only failures with `console.error`.
