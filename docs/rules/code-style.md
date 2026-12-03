# Code style

## TypeScript

- Formatting: 2 spaces, single quotes, no semicolons, 120 columns. Match the file you are in.
- `any` is not allowed. Prefer inferred types; derive types from constants (`(typeof THEMES)[number]['id']`) instead of
  repeating string unions.
- Discriminated unions for anything with variants (`AgentEvent`, `ChatItem`), and a `switch` that covers every case.
- Import app code through `@/` (`@/*` → `./src/*`), never long relative paths across features.
- Use `??`, not `||`, for fallbacks.

## Rust

- `cargo fmt` owns formatting; `cargo clippy` must be clean. Edition 2024.
- See [rust/conventions.md](rust/conventions.md) for errors, async and naming.

## Comments

- Write a comment only when removing it would lead the next person into a mistake: a hidden constraint, a workaround
  for a library or platform bug, an order that matters, a value with a reason behind it. Otherwise write none.
- Never describe what a file, function, type or prop does. Names and types say that. No JSDoc or doc-comment blocks
  by default.
- One line, two at most. A longer explanation belongs in a doc or a spec.
- Tool directives (`eslint-disable`, `@ts-expect-error` with a reason, `#[allow(...)]` with a reason) and license
  headers are not comments under this rule.
