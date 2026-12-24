use crate::voice::dictation::is_unspaced;

// Follows `src/features/voice/transcript.ts`, which does the same for the message box.
#[derive(Debug, Default)]
pub struct Transcript {
    settled: String,
    open: String,
}

fn join(before: &str, after: &str) -> String {
    let needs_space = match (before.chars().last(), after.chars().next()) {
        (Some(last), Some(first)) => {
            !last.is_whitespace() && !is_unspaced(last) && !is_unspaced(first)
        }
        _ => false,
    };
    let space = if needs_space { " " } else { "" };
    format!("{before}{space}{after}")
}

impl Transcript {
    pub fn add(&mut self, text: String, revised: Option<String>) {
        if let Some(revised) = revised {
            self.open = revised;
            return;
        }
        self.settled = self.text();
        self.open = text;
    }

    // A line break would send a message or run a command in the app that gets the text.
    pub fn text(&self) -> String {
        join(&self.settled, &self.open)
            .split(|letter: char| letter.is_whitespace() || letter.is_control())
            .filter(|word| !word.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heard(pieces: &[(&str, Option<&str>)]) -> String {
        let mut transcript = Transcript::default();
        for (text, revised) in pieces {
            transcript.add((*text).to_owned(), revised.map(str::to_owned));
        }
        transcript.text()
    }

    #[test]
    fn a_revision_replaces_everything_since_the_last_new_piece() {
        assert_eq!(heard(&[]), "");
        let pieces = [
            ("One two.", None),
            ("Three", None),
            ("four", Some("Three four")),
            ("five.", Some("Three, four, five.")),
            ("Six.", None),
        ];
        assert_eq!(heard(&pieces), "One two. Three, four, five. Six.");
    }

    #[test]
    fn no_space_goes_between_letters_that_need_none() {
        assert_eq!(heard(&[("你好。", None), ("世界", None)]), "你好。世界");
    }

    #[test]
    fn no_line_break_or_control_character_gets_through() {
        assert_eq!(
            heard(&[
                ("Line\n", None),
                ("rm\r\n -rf\u{2028}\u{1b}[A\t\u{85}x\n", None)
            ]),
            "Line rm -rf [A x"
        );
        assert_eq!(heard(&[("\n\u{7}", None)]), "");
    }
}
