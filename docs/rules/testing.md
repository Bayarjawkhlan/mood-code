# Testing

- TypeScript: commit Vitest tests for pure logic (stores, parsers, `protocol/client`, formatters), beside the file they
  test as `*.test.ts`. `packages/protocol` keeps its `node --test` suite in `ts/test/`.
- No render or snapshot tests of components. A temporary test to check a change is fine; delete it before the change is
  done.
- Rust: unit tests live in a `#[cfg(test)] mod tests` at the bottom of the file they test. Keep tests for pure logic
  that is easy to break and hard to check by hand: CLI event parsers, path handling, git status parsing.
- Agent adapters: when a CLI changes its JSON output, capture a real line from it and add it to the adapter's tests.
