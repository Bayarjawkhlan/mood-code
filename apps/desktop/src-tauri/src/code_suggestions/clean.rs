const TEXT_MAX_CHARS: usize = 4_000;
// A shorter repeat is as likely the code itself, such as the `a` of `a + b`.
const REPEAT_MIN_CHARS: usize = 3;
const CURSOR: &str = "<|cursor|>";

// Chat models wrap code in Markdown and repeat what is around the cursor, whatever they are told.
pub fn insertion(answer: &str, before: &str, after: &str) -> String {
    let answer = answer.replace("\r\n", "\n").replace(CURSOR, "");
    let text = without_fence(without_thoughts(&answer));
    let text = without_start(text, before);
    let text = without_end(text, after).trim_end();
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

fn without_fence(text: &str) -> &str {
    let Some((_, rest)) = text.split_once("```") else {
        return text;
    };
    // The rest of the opening line names the language.
    let Some((_, code)) = rest.split_once('\n') else {
        return text;
    };
    let code = code.split_once("```").map_or(code, |(code, _)| code);
    code.strip_suffix('\n').unwrap_or(code)
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn without_start<'a>(text: &'a str, before: &str) -> &'a str {
    let line = before.rsplit('\n').next().unwrap_or_default().trim_start();
    if line.chars().any(is_word)
        && let Some(rest) = text.trim_start().strip_prefix(line)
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

fn without_end<'a>(text: &'a str, after: &str) -> &'a str {
    let text = text.trim_end();
    for (at, _) in text.char_indices() {
        let end = &text[at..];
        let is_there = after.starts_with(end) || after.trim_start().starts_with(end.trim_start());
        if is_there && is_repeat_of_end(text, end) {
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
            assert_eq!(insertion(answer, "  return ", "\n}\n"), "a + b", "{answer}");
        }
        assert_eq!(insertion("<think>never ends", "x", ""), "");
        assert_eq!(insertion("one\r\ntwo", "", ""), "one\ntwo");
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
    }

    #[test]
    fn a_very_long_answer_ends_at_a_line() {
        let answer = "0123456789\n".repeat(1_000);
        let text = insertion(&answer, "", "");
        assert!(text.len() <= TEXT_MAX_CHARS && text.ends_with("0123456789"));
        assert_eq!(insertion(" \n\n", "", ""), "");
    }
}
