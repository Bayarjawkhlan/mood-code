# 0006. TanStack Router single-page app with shadcn and Zustand

- Date: 2026-12-04
- Status: Accepted

## Decision

- TanStack Router with file routes (`src/routes/`), generated route tree, code splitting per route.
- shadcn/ui (all components vendored in `src/components/ui/`) on Tailwind v4.
- Zustand for client state; no server-state library, because every "server" call is a local Tauri command.

## Why

The same stack and structure as the owner's other admin apps (route file is the page, feature folders), so rules and
skills carry over. Type-safe routes and params come for free.

## Cost

The router plugin must run before the React plugin in `vite.config.ts`, and `routeTree.gen.ts` must be regenerated
(any `vite` run does it) before type-checking a new route.
