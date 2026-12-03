# Testing

- Rust: unit tests live in a `#[cfg(test)] mod tests` at the bottom of the file they test. Keep tests for pure logic
  that is easy to break and hard to check by hand: CLI event parsers, path handling, git status parsing.
- Frontend: no committed render tests. A temporary test to check a change is fine; delete it before the change is done.
- Agent adapters: when a CLI changes its JSON output, capture a real line from it and add it to the adapter's tests.
