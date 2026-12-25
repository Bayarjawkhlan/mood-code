const TEXT_MAX_CHARS: usize = 4_000;
// A shorter repeat is as likely the code itself, such as the `a` of `a + b`.
const REPEAT_MIN_CHARS: usize = 3;
const CURSOR: &str = "<|cursor|>";

const BLANKS: [char; 2] = [' ', '\t'];

// Chat models wrap code in Markdown, whatever they are told. In a Markdown file a fence is as likely the text itself.
pub fn unwrapped(answer: &str, file_name: &str) -> String {
    let answer = answer.replace(CURSOR, "");
    let text = without_thoughts(&answer);
    let name = file_name.to_lowercase();
    let is_markdown = [".md", ".mdx", ".markdown"]
        .iter()
        .any(|ending| name.ends_with(ending));
    if is_markdown {
        text
    } else {
        without_fence(text)
    }
    .to_owned()
}

// Models repeat what is around the cursor, too.
pub fn insertion(answer: &str, before: &str, after: &str) -> String {
    let answer = answer.replace("\r\n", "\n");
    let text = without_start(&answer, before);
    let text = without_end(text, before, after).trim_end();
    cut(text).to_owned()
}

fn without_thoughts(text: &str) -> &str {
    match text.trim_start().strip_prefix("<think>") {
        Some(rest) => rest
            .split_once("</think>")
            .map_or("", |(_, text)| text.trim_start_matches('\n')),
        None => text,
    }
}

// Only at the start of a line: code can hold a fence too, as in a doc comment.
fn split_at_fence(text: &str) -> Option<(&str, &str)> {
    text.strip_prefix("```")
        .map(|rest| ("", rest))
        .or_else(|| text.split_once("\n```"))
}

fn without_fence(text: &str) -> &str {
    // The rest of the opening line names the language.
    let Some((_, code)) = split_at_fence(text).and_then(|(_, rest)| rest.split_once('\n')) else {
        return text;
    };
    split_at_fence(code).map_or(code, |(code, _)| code)
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn line_of(before: &str) -> &str {
    before.rsplit('\n').next().unwrap_or_default()
}

fn without_start<'a>(text: &'a str, before: &str) -> &'a str {
    let line = line_of(before).trim_start();
    // Not past a line break: a new line that equals this one is code, such as the next `</div>`.
    if line.chars().any(is_word)
        && let Some(rest) = text.trim_start_matches(BLANKS).strip_prefix(line)
    {
        return rest;
    }
    // The longest end of the line that the text starts with again, from a whole word on.
    let mut last = None;
    for (at, c) in line.char_indices() {
        let repeat = &line[at..];
        let is_start = is_word(c) && !last.is_some_and(is_word);
        last = Some(c);
        if is_start
            && repeat.chars().count() >= REPEAT_MIN_CHARS
            && let Some(rest) = text.strip_prefix(repeat)
        {
            return rest;
        }
    }
    text
}

fn open_brackets(text: &str) -> i64 {
    text.chars()
        .map(|c| match c {
            '(' | '[' | '{' => 1,
            ')' | ']' | '}' => -1,
            _ => 0,
        })
        .sum()
}

fn is_odd(text: &str, quote: char) -> bool {
    text.matches(quote).count() % 2 == 1
}

// The editor closes brackets and quotes by itself, so the closing one is often there already.
fn is_repeat_of_end(text: &str, end: &str) -> bool {
    let core = end.trim();
    if core.is_empty() {
        return false;
    }
    if core.chars().filter(|c| is_word(*c)).count() >= REPEAT_MIN_CHARS {
        return true;
    }
    if core.chars().any(is_word) {
        return false;
    }
    if let Some(quote) = core.chars().find(|c| matches!(c, '"' | '\'' | '`')) {
        return is_odd(text, quote);
    }
    open_brackets(core) < 0 && open_brackets(text) < 0
}

// Not in the middle of a word: `name` does not begin `names`.
fn begins_with(text: &str, start: &str) -> bool {
    text.strip_prefix(start)
        .is_some_and(|rest| !(start.ends_with(is_word) && rest.starts_with(is_word)))
}

// The first line with something on it, with its indentation, when the text starts with a line break.
fn next_line(text: &str) -> Option<&str> {
    let start = text.len() - text.trim_start().len();
    text[..start].rfind('\n').map(|at| &text[at + 1..])
}

fn is_closing(end: &str) -> bool {
    !end.chars()
        .any(|c| is_word(c) || matches!(c, '"' | '\'' | '`'))
}

fn without_end<'a>(text: &'a str, before: &str, after: &str) -> &'a str {
    let text = text.trim_end();
    let line = line_of(before);
    let whole = line.trim().is_empty().then(|| format!("{line}{text}"));
    let rest_of_line = after.trim_start_matches(BLANKS);
    let below = next_line(after);
    for (at, _) in text.char_indices() {
        let end = &text[at..];
        // The line below only counts as repeated by a line of its own, equally indented, or `</div>` closes the wrong
        // element. Closing brackets are counted instead.
        let is_below = below.is_some_and(|below| {
            if is_closing(end) {
                return begins_with(below.trim_start(), end.trim_start());
            }
            let own = next_line(end).or(whole.as_deref().filter(|_| at == 0));
            own.is_some_and(|own| begins_with(below, own))
        });
        if (is_below || begins_with(rest_of_line, end.trim_start_matches(BLANKS)))
            && is_repeat_of_end(text, end)
        {
            return &text[..at];
        }
    }
    text
}

fn cut(text: &str) -> &str {
    let Some((end, _)) = text.char_indices().nth(TEXT_MAX_CHARS) else {
        return text;
    };
    let text = &text[..end];
    text.rfind('\n').map_or(text, |line_end| &text[..line_end])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_comes_out_of_markdown_and_thoughts() {
        for answer in [
            "a + b",
            "```ts\na + b\n```",
            "Here is the code:\n```\na + b\n```\nIt adds them.",
            "<think>add them</think>\na + b",
            "a + b<|cursor|>",
            "a + b\n",
        ] {
            let code = unwrapped(answer, "a.ts");
            assert_eq!(insertion(&code, "  return ", "\n}\n"), "a + b", "{answer}");
        }
        assert_eq!(unwrapped("<think>never ends", "a.ts"), "");
        assert_eq!(insertion("one\r\ntwo", "", ""), "one\ntwo");
    }

    #[test]
    fn a_fence_that_belongs_to_the_code_stays() {
        let doc = "/// ```\n/// let x = add(1, 2);\n/// ```\npub fn add() {}";
        assert_eq!(unwrapped(doc, "lib.rs"), doc);
        let steps = "Run this:\n\n```sh\nnpm i\n```\n";
        assert_eq!(unwrapped(steps, "README.md"), steps);
    }

    #[test]
    fn a_repeated_start_of_the_line_goes() {
        assert_eq!(insertion("return a + b", "  return ", ""), "a + b");
        assert_eq!(insertion("  return a + b;", "  return a", ""), " + b;");
        assert_eq!(insertion("total + 1", "let next = total", ""), " + 1");
        assert_eq!(insertion("x = 1", "x", ""), " = 1");
        assert_eq!(insertion("a + b", "return a", ""), "a + b");
        assert_eq!(insertion("al(x)", "let total = tot", ""), "al(x)");
        assert_eq!(insertion(")", "call()\n)", ""), ")");
        for (answer, before) in [
            ("\n  </div>\n)", "    </div>"),
            ("\n  <div>Hi</div>\n</div>", "<div>"),
            ("\nend", "  end"),
        ] {
            assert_eq!(insertion(answer, before, ""), answer);
        }
    }

    #[test]
    fn what_is_already_after_the_cursor_goes() {
        assert_eq!(insertion("a, b)", "add(", ")"), "a, b");
        assert_eq!(insertion("value()", "add(", ")"), "value()");
        assert_eq!(insertion("value())", "add(", ")"), "value()");
        assert_eq!(insertion("hello\"", "say(\"", "\")"), "hello");
        assert_eq!(insertion("a + b;\n}", "return ", "\n}\n"), "a + b;");
        assert_eq!(
            insertion("a();\nreturn done;", "", "\nreturn done;\n}"),
            "a();"
        );
        assert_eq!(insertion("if (a) { b() }", "", "}"), "if (a) { b() }");
        assert_eq!(insertion("  a();\n}", "if (x) {\n", "\n  }"), "  a();");
        assert_eq!(
            insertion("return done;", "a();\n  ", "\n  return done;"),
            ""
        );
        assert_eq!(insertion("CurrentUser()", "get", "User()"), "Current");
    }

    #[test]
    fn code_like_the_next_line_stays() {
        for (answer, before, after) in [
            ("current_user", "const owner = ", "\nuser.save()"),
            ("name", "const a = ", "\nname.trim()"),
            ("username", "  title: item.", "\n  name: 1"),
            ("name", "{ ", "names: 1 }"),
            ("Hi</div>", "<div>\n  <div>", "\n</div>"),
            ("\n    Hi\n  </div>", "<div>\n  <div>", "\n</div>"),
        ] {
            assert_eq!(insertion(answer, before, after), answer);
        }
    }

    #[test]
    fn a_very_long_answer_ends_at_a_line() {
        let answer = "0123456789\n".repeat(1_000);
        let text = insertion(&answer, "", "");
        assert!(text.len() <= TEXT_MAX_CHARS && text.ends_with("0123456789"));
        assert_eq!(insertion(" \n\n", "", ""), "");
    }
}
