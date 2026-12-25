use std::sync::LazyLock;

use regex::Regex;

use crate::memory::holds_key;

// Beside the names every other part of the app keeps closed.
const SECRET_NAMES: [&str; 5] = [
    ".npmrc",
    ".pypirc",
    ".htpasswd",
    ".dockercfg",
    "credentials",
];
const SECRET_ENDINGS: [&str; 7] = [
    ".env",
    ".tfvars",
    ".tfstate",
    "secrets.yml",
    "secrets.yaml",
    "secrets.json",
    "secrets.toml",
];

// In these a bare word after a name is an expression. In every other file it is the value itself.
const CODE_ENDINGS: [&str; 41] = [
    "astro", "c", "cc", "cjs", "clj", "cpp", "cs", "css", "cts", "dart", "ex", "exs", "go", "h",
    "hpp", "hs", "html", "java", "js", "jsx", "kt", "kts", "less", "lua", "m", "mjs", "mm", "mts",
    "php", "py", "rb", "rs", "scala", "scss", "svelte", "swift", "ts", "tsx", "vue", "zig", "ml",
];

const NAMES: &str = r"(passw(?:or)?d|passphrase|secret(?:[_-]?key)?|private[_-]?key|(?:api|access|auth)[_-]?key|token)";

fn compiled(pattern: &str) -> Option<Regex> {
    Regex::new(pattern).ok()
}

// `token: Token` and `password = read()` are everywhere in code, so there the value has to be written out.
static WRITTEN_OUT: LazyLock<[Option<Regex>; 5]> = LazyLock::new(|| {
    [
        // With or without a type: `password: "…"`, `api_key: &str = "…"`.
        compiled(&format!(
            r#"(?i){NAMES}["']?(?:\s*:[^=\n",;]{{1,40}})?\s*(?:=>|:=|={{1,3}}|:)\s*(?:"([^\s"]{{8,}})"|'([^\s']{{8,}})'|`([^\s`]{{8,}})`)"#
        )),
        compiled(&format!(r#"(?i)--{NAMES}[= ]([^\s"'`]{{8,}})"#)),
        compiled(&format!(r"(?i)<{NAMES}>\s*([^\s<]{{8,}})\s*</")),
        compiled(r#"(?i);\s?(password|pwd)=([^\s;"'`]{6,})"#),
        compiled(r"(?i)\b(password|identified\s+by)\s+'([^\s']{8,})'"),
    ]
});

static LINE_IN_CODE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    let names = NAMES.to_uppercase();
    compiled(&format!(
        r#"(?m)^\s*(?:export\s+)?[A-Z0-9_]*{names}\s*[:=]\s*([^\s"'`<>{{}}()]{{8,}})\s*(?:(?:#|;|//).*)?$"#
    ))
});

static LINE_IN_SETTINGS: LazyLock<Option<Regex>> = LazyLock::new(|| {
    compiled(&format!(
        r#"(?im)^\s*(?:-\s+)?(?:(?:export|set|setx|env|arg)\s+)?["']?[\w.\-]*{NAMES}["']?\s*[:=]\s*([^\s"'`]{{8,}})\s*(?:[#;].*)?$"#
    ))
});

// Such as `${DB_PASSWORD}`, `$TOKEN`, `{{ token }}`, `<your-key>` and `********`.
fn is_stand_in(value: &str) -> bool {
    let is_name = |text: &str| text.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    ["${", "$(", "{{", "#{", "%{", "<%"]
        .iter()
        .any(|mark| value.contains(mark))
        || value.strip_prefix('$').is_some_and(is_name)
        || (value.starts_with('<') && value.ends_with('>'))
        || (value.starts_with('{') && value.ends_with('}'))
        || value.chars().all(|c| value.starts_with(c))
}

// `config.apiKey,` in an object.
fn is_expression(value: &str) -> bool {
    let bare = value.trim_end_matches([',', ';']);
    let parts: Vec<&str> = bare.split(['.', ':', '?', '!']).collect();
    let is_name = |part: &&str| {
        !part.starts_with(|c: char| c.is_ascii_digit())
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '$'))
    };
    (parts.len() > 1 || bare != value) && parts.iter().all(is_name)
}

// A token without a digit is as likely the name of one.
fn is_value_of(name: &str, value: &str) -> bool {
    let name = name.to_lowercase();
    let is_sure = !(name == "token" || name.starts_with('a'));
    !is_stand_in(value) && (is_sure || value.chars().any(|c| c.is_ascii_digit()))
}

fn finds(pattern: Option<&Regex>, text: &str, is_secret: impl Fn(&str, &str) -> bool) -> bool {
    pattern.is_some_and(|pattern| {
        pattern.captures_iter(text).any(|found| {
            let mut groups = found.iter().skip(1).flatten().map(|group| group.as_str());
            matches!((groups.next(), groups.next()), (Some(name), Some(value)) if is_secret(name, value))
        })
    })
}

pub fn is_secret_file(name: &str) -> bool {
    let lower = name.to_lowercase();
    crate::user_plugins::is_secret_name(name)
        || SECRET_NAMES.contains(&lower.as_str())
        || SECRET_ENDINGS.iter().any(|ending| lower.ends_with(ending))
}

pub fn holds_secret(file_name: &str, text: &str) -> bool {
    let ending = file_name.rsplit_once('.').map(|(_, ending)| ending);
    let is_code = ending.is_some_and(|ending| {
        CODE_ENDINGS
            .iter()
            .any(|known| known.eq_ignore_ascii_case(ending))
    });
    let is_on_a_line = if is_code {
        finds(LINE_IN_CODE.as_ref(), text, |name, value| {
            is_value_of(name, value) && !is_expression(value)
        })
    } else {
        finds(LINE_IN_SETTINGS.as_ref(), text, is_value_of)
    };
    is_on_a_line
        || holds_key(text)
        || WRITTEN_OUT
            .iter()
            .any(|pattern| finds(pattern.as_ref(), text, is_value_of))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_pattern_is_valid() {
        assert!(WRITTEN_OUT.iter().all(Option::is_some));
        assert!(LINE_IN_CODE.is_some() && LINE_IN_SETTINGS.is_some());
    }

    #[test]
    fn files_that_hold_secrets_are_known_by_name() {
        for name in [
            ".env",
            ".env.local",
            "app.env",
            "Prod.ENV",
            "server.pem",
            ".npmrc",
            "credentials",
            "prod.tfvars",
            "secrets.yml",
        ] {
            assert!(is_secret_file(name), "{name}");
        }
        for name in ["env.ts", "secrets.rs", "environment.yml", "main.tf"] {
            assert!(!is_secret_file(name), "{name}");
        }
    }

    #[test]
    fn a_written_out_secret_is_found() {
        for (name, text) in [
            ("a.yml", "password: correcthorse1"),
            ("a.yml", "db:\n  secret: abcdefgh1234\n  port: 1"),
            ("compose.yaml", "    - DB_PASSWORD=Pa$$word99"),
            ("app.properties", "spring.datasource.password=correcthorse"),
            ("Dockerfile", "ENV API_TOKEN=abcd1234efgh"),
            ("run.sh", "export API_TOKEN=abcd1234efgh # prod"),
            ("run.sh", "mysql --password=correcthorse"),
            ("a.py", "DB_PASSWORD=\"Pa$$word99\""),
            ("a.py", "JWT_SECRET = \"mysupersecretvalue\""),
            ("a.py", "SECRET_KEY = \"django-insecure-x#k3@9v!q0&zz1\""),
            ("a.ts", "DB_PASSWORD=correcthorse\n"),
            ("a.ts", "password: \"correcthorse\"\n"),
            ("a.ts", "const password: string = 'correcthorse'"),
            ("a.ts", "stripe(\"sk_live_51Habcdefghijkl0123456\")"),
            ("a.rs", "const API_KEY: &'static str = \"abcd1234efgh\";"),
            ("a.cs", "\"Server=db;User Id=sa;Password=horse12;\""),
            ("a.go", "token := `abcd1234efgh`"),
            ("pom.xml", "<password>correcthorse</password>"),
            ("a.sql", "CREATE ROLE me PASSWORD 'correcthorse'"),
            ("a.json", "{ \"apiKey\": \"abcd1234efgh\" }"),
            ("a.ts", "postgres://me:hunter2@db.example/app"),
        ] {
            assert!(holds_secret(name, text), "{text}");
        }
    }

    #[test]
    fn code_about_secrets_is_no_secret() {
        for (name, text) in [
            ("a.rs", "let token: CancellationToken = other;"),
            ("a.ts", "const password = readPassword(input);"),
            (
                "a.ts",
                "type Props = { secret: boolean; apiKey: ApiKeyField }",
            ),
            (
                "a.ts",
                "  API_KEY: config.apiKey,\n  API_TOKEN: apiTokenFromEnv,",
            ),
            ("a.ts", "const url = 'http://localhost:3000/@me'"),
            ("a.ts", "const apiKey = `${prefix}-key-1`"),
            ("a.tsx", "<input type=\"password\" name=\"password1\" />"),
            ("a.ts", "token: 'accessToken'"),
            ("a.py", "API_KEY = os.environ[\"API_KEY_1\"]"),
            ("a.yml", "password: \"${DB_PASSWORD}\""),
            ("a.yml", "token: ${{ secrets.GITHUB_TOKEN }}"),
            ("a.yml", "password: $DB_PASSWORD_1"),
            ("a.yml", "api_key: <your-api-key-1>"),
            ("a.yml", "password: ********"),
            ("README.md", "Password: ask the owner of the project"),
        ] {
            assert!(!holds_secret(name, text), "{text}");
        }
    }
}
