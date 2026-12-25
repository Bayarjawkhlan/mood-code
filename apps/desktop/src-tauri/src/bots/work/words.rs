use std::sync::LazyLock;

use regex::{Captures, Regex};

// Nobody sees it, and GitHub and Linear read no name or number across it.
const BREAK: char = '\u{200b}';
const TITLE_MIN_CHARS: usize = 12;
const NAME_MIN_CHARS: usize = 3;

macro_rules! pattern {
    ($name:ident, $text:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| {
            #[allow(clippy::expect_used)]
            Regex::new($text).expect("a fixed pattern")
        });
    };
}

pattern!(
    ENTITY,
    r"&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);?"
);
pattern!(MENTION, r"(^|[^A-Za-z0-9_])@([A-Za-z0-9_\[])");
pattern!(NUMBER, r"#([0-9])");
pattern!(GH_NUMBER, r"(?i)\b(gh-)([0-9])");
pattern!(
    GITHUB_ADDRESS,
    r"(?i)(^|[^\w.-])(?:www\.)?github\.com([/:])"
);
pattern!(
    LINEAR_ISSUE,
    r"(?i)\b(?:clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|complet(?:e[sd]?|ing)|implement(?:s|ed|ing)?|refs?|references|part of|related to|contributes to|towards)\b[^A-Za-z0-9\n]*(?:issues?\s+)?[A-Z][A-Z0-9]*-[0-9]+(?:(?:[\s,&]|and)+[A-Z][A-Z0-9]*-[0-9]+)*"
);
pattern!(ISSUE_ID, r"(?i)\b([A-Z][A-Z0-9]*)-([0-9]+)");
pattern!(
    STANDARD,
    r"(?i)^(?:utf|sha|iso|rfc|aes|cve|md|http|tls|ipv|es)$"
);
pattern!(
    PRIVATE_ADDRESS,
    r"(?i)(?:https?://)?[\w.-]*(?:slack\.com|linear\.app)(?:[/:?#][^\s)>\]]*)?"
);

// The words of a bot go out in its owner's name. In here they mention nobody, close nothing and hide nothing.
pub fn plain(text: &str) -> String {
    let text = ENTITY.replace_all(text, "&amp;$1;");
    let text = text.replace("<!", "&lt;!").replace("<?", "&lt;?");
    let text = MENTION.replace_all(&text, format!("${{1}}@{BREAK}$2"));
    let text = NUMBER.replace_all(&text, format!("#{BREAK}$1"));
    let text = GH_NUMBER.replace_all(&text, format!("$1{BREAK}$2"));
    // GitHub's own address for links that should not count as naming the issue.
    let text = GITHUB_ADDRESS.replace_all(&text, "${1}redirect.github.com$2");
    LINEAR_ISSUE
        .replace_all(&text, |found: &Captures| {
            ISSUE_ID
                .replace_all(&found[0], |id: &Captures| {
                    if STANDARD.is_match(&id[1]) {
                        id[0].to_string()
                    } else {
                        format!("{}-{BREAK}{}", &id[1], &id[2])
                    }
                })
                .into_owned()
        })
        .into_owned()
}

// What only the people of the workspace know about the request.
#[derive(Default)]
pub struct Private<'a> {
    pub title: &'a str,
    pub reference: Option<&'a str>,
    pub requester: Option<&'a str>,
}

fn without(text: &str, private: &str, min: usize, instead: &str) -> String {
    let private = private.trim();
    if private.chars().count() < min {
        return text.to_string();
    }
    let edge = |char: Option<char>| match char {
        Some(char) if char.is_alphanumeric() => r"\b",
        _ => "",
    };
    let words: Vec<String> = private.split_whitespace().map(regex::escape).collect();
    let pattern = format!(
        "(?i){}{}{}",
        edge(private.chars().next()),
        words.join(r"\s+"),
        edge(private.chars().last())
    );
    Regex::new(&pattern).map_or_else(
        |_| instead.to_string(),
        |found| {
            found
                .replace_all(text, regex::NoExpand(instead))
                .into_owned()
        },
    )
}

impl Private<'_> {
    pub fn left_out_of(&self, text: &str) -> String {
        let mut text = PRIVATE_ADDRESS.replace_all(text, "").into_owned();
        text = without(&text, self.title, TITLE_MIN_CHARS, "the request");
        if let Some(reference) = self.reference {
            text = without(&text, reference, NAME_MIN_CHARS, "");
        }
        if let Some(requester) = self.requester {
            let requester = requester.trim_start_matches('@');
            text = without(&text, requester, NAME_MIN_CHARS, "somebody");
            for name in requester.split_whitespace() {
                text = without(&text, name, NAME_MIN_CHARS, "somebody");
            }
        }
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_is_mentioned_closed_or_hidden() {
        for (text, broken) in [
            ("@ana, (@org/team) _@bo", "@|ana, (@|org/team) _@bo"),
            (
                "&#64;ana &#x40;ana &commat;ana",
                "&amp;#|64;ana &amp;#x40;ana &amp;commat;ana",
            ),
            ("Fixes #12 and o/r#3, GH-4", "Fixes #|12 and o/r#|3, GH-|4"),
            ("Fixes &num;12 &#3512", "Fixes &amp;num;12 &amp;#|3512;"),
            (
                "Fixes https://github.com/o/r/issues/1 http://WWW.GitHub.com/o/r/pull/2",
                "Fixes https://redirect.github.com/o/r/issues/1 http://redirect.github.com/o/r/pull/2",
            ),
            (
                "closes ENG-1, ENG-2 and OPS-3",
                "closes ENG-|1, ENG-|2 and OPS-|3",
            ),
            ("Part of: issue eng-1", "Part of: issue eng-|1"),
            (
                "<!<!---- <!--<!-- <?x",
                "&lt;!&lt;!---- &lt;!--&lt;!-- &lt;?x",
            ),
        ] {
            assert_eq!(plain(text), broken.replace('|', "\u{200b}"));
        }
    }

    #[test]
    fn ordinary_words_stay_as_they_are() {
        for text in [
            "fix: UTF-8 names, see ana@example.com",
            "a && b, x & y; #hash, C# 12, `Vec<u8>` <!",
            "Uses mygithub.com/x and ENG-1",
        ] {
            assert_eq!(plain(text), text.replace("<!", "&lt;!"));
        }
    }

    #[test]
    fn a_public_text_says_nothing_about_the_request() {
        let private = Private {
            title: "Acme cannot log in",
            reference: Some("#big-customers"),
            requester: Some("Ana Lee"),
        };
        let text = "fix: acme  cannot log in (#big-customers), asked by Ana and @ana lee: \
                    https://acme.slack.com/archives/C1/p2 [x](https://linear.app/a/issue/ENG-1) analysis";
        assert_eq!(
            private.left_out_of(text),
            "fix: the request (), asked by somebody and @somebody:  [x]() analysis"
        );
    }
}
