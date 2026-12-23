use unicode_normalization::UnicodeNormalization;

// Hidden and direction-changing characters could make a command or a title read as another one, or carry orders to
// an agent that the user does not see.
pub fn is_hidden_char(char: char) -> bool {
    char.is_control()
        || matches!(char,
            '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{17b4}' | '\u{17b5}'
            | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}'
            | '\u{2060}'..='\u{206f}' | '\u{2800}' | '\u{3164}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}'
            | '\u{ffa0}' | '\u{fff0}'..='\u{fffb}' | '\u{1d173}'..='\u{1d17a}' | '\u{e0000}'..='\u{e0fff}')
}

// For titles, notifications and status text.
pub fn line(text: &str, max: usize) -> String {
    text.chars()
        .filter(|char| !is_hidden_char(*char))
        .take(max)
        .collect::<String>()
        .trim()
        .to_owned()
}

// For the message box, where line breaks and tabs belong to the text.
pub fn block(text: &str) -> String {
    text.chars()
        .filter(|char| matches!(char, '\n' | '\t') || !is_hidden_char(*char))
        .collect()
}

// macOS opens `.VSCODE` and `.vſcode` as `.vscode`. Going up and down folds both to the same letters.
pub fn fold_name(name: &str) -> String {
    name.chars()
        .filter(|char| !is_hidden_char(*char))
        .flat_map(char::to_uppercase)
        .flat_map(char::to_lowercase)
        .collect()
}

fn look(char: char) -> char {
    match char {
        '0' | 'ο' | 'о' | 'օ' | 'ס' | 'ᴏ' | 'ø' | 'ө' | 'σ' => 'o',
        'м' | 'ᴍ' | 'ṃ' | 'ɱ' => 'm',
        'ԁ' | 'ɗ' | 'đ' | 'ᴅ' | 'ժ' => 'd',
        'с' | 'ϲ' | 'ᴄ' | 'ƈ' => 'c',
        'е' | 'є' | 'ε' | 'ҽ' | 'ᴇ' | '3' | 'ə' => 'e',
        other => other,
    }
}

// How a name looks at a glance: without case, spaces, marks and accents, with letters that pass for others swapped.
pub fn skeleton(name: &str) -> String {
    name.nfkd()
        .filter(|char| char.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .map(look)
        .collect::<String>()
        .replace("rn", "m")
        .replace("cl", "d")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_characters_are_dropped_everywhere() {
        let hidden =
            "\u{e0041}\u{e01ef}\u{e0100}\u{202e}\u{2066}\u{200b}\u{200d}\u{feff}\u{ad}\u{1b}\r";
        for char in hidden.chars() {
            assert!(is_hidden_char(char), "{:x}", char as u32);
        }
        assert_eq!(line(&format!(" a{hidden}\n\tb "), 80), "ab");
        assert_eq!(block(&format!("a{hidden}\n\tb")), "a\n\tb");
        assert_eq!(line("äöü 日本 é", 5), "äöü 日");
    }

    #[test]
    fn names_fold_as_the_disk_folds_them() {
        for name in [".vscode", ".VSCode", ".v\u{17f}code", ".vs\u{200d}code"] {
            assert_eq!(fold_name(name), ".vscode", "{name}");
        }
    }

    #[test]
    fn look_alike_names_share_a_skeleton() {
        for name in [
            "Mood Code",
            "mood-code",
            "MOODCODE",
            "Мооd Соdе",
            "M00d C0de",
            "Móöd Cödé",
            "Ｍｏｏｄ Ｃｏｄｅ",
            "rnood code",
            "Mood\u{200b}Code",
            "M\u{1d428}od Code",
        ] {
            assert_eq!(skeleton(name), "moodcode", "{name}");
        }
        assert_ne!(skeleton("Moon Code"), "moodcode");
    }
}
