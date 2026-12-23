use crate::error::{AppError, AppResult};

// Characters that show as nothing or change the direction of what follows. `hiddenRuns` in `features/bots/hidden.ts`
// marks the same ones in a review.
pub fn is_hidden(c: char) -> bool {
    c.is_control()
        || matches!(c,
            '\u{00ad}'
            | '\u{034f}'
            | '\u{061c}'
            | '\u{115f}'..='\u{1160}'
            | '\u{17b4}'..='\u{17b5}'
            | '\u{180b}'..='\u{180f}'
            | '\u{200b}'..='\u{200f}'
            | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}'
            | '\u{3164}'
            | '\u{fe00}'..='\u{fe0f}'
            | '\u{feff}'
            | '\u{ffa0}'
            | '\u{fff0}'..='\u{fffb}'
            | '\u{1d173}'..='\u{1d17a}'
            | '\u{e0000}'..='\u{e0fff}')
}

pub fn one_line_of(raw: &str, max: usize, what: &str) -> AppResult<String> {
    let line = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.is_empty() {
        return Err(AppError::msg(format!("{what} is empty")));
    }
    if line.chars().count() > max {
        return Err(AppError::msg(format!(
            "{what} can have at most {max} characters"
        )));
    }
    if line.chars().any(is_hidden) {
        return Err(AppError::msg(format!(
            "{what} contains invisible characters"
        )));
    }
    Ok(line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_one_visible_line() {
        assert_eq!(one_line_of(" Moss \n Bot ", 20, "It").unwrap(), "Moss Bot");
        assert_eq!(
            one_line_of("Grüne 日本 🌿", 20, "It").unwrap(),
            "Grüne 日本 🌿"
        );
        for bad in [
            "",
            "  ",
            "Mo\u{200b}ss",
            "\u{202e}ssoM",
            "Mo\u{e0041}ss",
            "a\u{0}b",
        ] {
            assert!(one_line_of(bad, 20, "It").is_err(), "{bad:?}");
        }
        assert!(one_line_of(&"a".repeat(21), 20, "It").is_err());
    }
}
