use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;
use tauri::State;

use super::changes::{CONFIG_NAME, Compared, is_ci, name_of};
use crate::error::{AppResult, blocking};
use crate::git::parse_numstat;
use crate::git::source_control::GitProbe;
use crate::memory::contains_secret;
use crate::user_plugins::is_secret_name;

const MAX_LINES: u64 = 300;
const MAX_CHANGED_FILES: usize = 12;
const MAX_SCAN_BYTES: usize = 4 * 1024 * 1024;

// What a person has to look at before it lands. In the order the card names them.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase")]
pub enum RiskRule {
    Secret,
    AgentRules,
    Ci,
    Auth,
    Payment,
    Migration,
    Dependencies,
    BuildConfig,
    Deletion,
    Submodule,
    FileMode,
    UnknownKind,
    Size,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Risk {
    rule: RiskRule,
    // The first file it is about; none for the size.
    path: Option<String>,
    count: usize,
}

macro_rules! pattern {
    ($name:ident, $text:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| {
            #[allow(clippy::expect_used)]
            Regex::new($text).expect("a fixed pattern")
        });
    };
}

pattern!(
    AGENT_RULES,
    r"(?ix)(?:^|/)(?:AGENTS|CLAUDE|GEMINI|SKILL)(?:\.[a-z]+)?\.md$ | (?:^|/)\.(?:claude|codex|cursor|agents|gemini|opencode|windsurf|kiro)/
    | (?:^|/)\.(?:cursorrules|windsurfrules|mcp\.json|worktreeinclude)$ | (?:^|/)(?:skills|hooks|rules)/.*\.(?:md|sh|toml|rules)$
    | copilot-instructions"
);
pattern!(
    AUTH_PATH,
    r"(?ix)auth | log[-_]?in | log[-_]?out | sign[-_]?(?:in|up|out) | session | passw | passkey | credential | permission
    | (?:^|[^a-z])(?:sso|jwt|acl|rbac|mfa|2fa|otp|csrf|cors|csp|token|tokens|role|roles|crypto|security|policy|policies)(?:[^a-z]|$)
    | middleware | entitlement"
);
pattern!(
    AUTH_TEXT,
    r"(?i)passw(?:or)?d|authenticat|authori[sz]|\bis_?admin|permission|\bjwt\b|bcrypt|argon2|csrf|oauth|access_?token|session_?(?:id|token)|\bsudo\b"
);
pattern!(
    PAYMENT_PATH,
    r"(?ix)payment | billing | invoice | checkout | stripe | paypal | subscription | refund | (?:^|[^a-z])(?:tax|price|prices|pricing|payout|wallet)(?:[^a-z]|$)"
);
pattern!(
    PAYMENT_TEXT,
    r"(?i)stripe|paypal|\bpayments?\b|\bbilling\b|\binvoices?\b|\brefunds?\b|\bpayouts?\b"
);
pattern!(
    MIGRATION,
    r"(?ix)migrat | \.sql$ | \.prisma$ | (?:^|/)(?:schema|structure)\.(?:rb|sql|ts|js|py|graphql)$ | (?:^|/)(?:alembic|flyway|liquibase|drizzle|supabase)/"
);
pattern!(
    MIGRATION_TEXT,
    r"(?i)\b(?:drop|alter|truncate|create)\s+(?:table|column|database|index|schema|type)\b|\bdelete\s+from\b"
);
pattern!(
    DEPENDENCIES,
    r"(?ix)(?:^|/)(?:package\.json | Cargo\.toml | go\.(?:mod|sum|work) | pyproject\.toml | Pipfile | Gemfile | Podfile | composer\.json
    | Package\.swift | pom\.xml | build\.gradle(?:\.kts)? | libs\.versions\.toml | requirements[^/]*\.(?:txt|in) | mix\.exs | deno\.jsonc?
    | npm-shrinkwrap\.json | package-lock\.json | \.npmrc | \.gemspec)$
    | \.lock$ | -lock\.(?:json|ya?ml)$ | \.lockb$ | \.resolved$ | (?:^|/)patches/ | (?:^|/)(?:vendor|third_party|node_modules)/"
);
pattern!(
    BUILD_CONFIG,
    r"(?ix)(?:^|/)(?:Dockerfile[^/]* | docker-compose[^/]* | compose\.ya?ml | Procfile | CMakeLists\.txt | \.git[a-z]+ | \.editorconfig
    | vercel\.json | netlify\.toml | fly\.toml | wrangler\.(?:toml|jsonc?) | app\.(?:json|config\.[a-z]+) | eas\.json | tauri[^/]*\.conf\.json
    | next\.config\.[a-z]+ | [^/]+\.config\.[a-z]+ | knip\.jsonc? | Info\.plist | AndroidManifest\.xml)$
    | (?:^|/)(?:capabilities|k8s|helm|terraform|deploy|infra|scripts|bin|tools)/
    | \.(?:tf|tfvars|entitlements|gradle|xcconfig|pbxproj|sh|bash|zsh|fish|bat|ps1|cmake|mk|ya?ml|toml|ini|cfg|conf|plist)$"
);
// Runs when something is installed, built or tested, or is loaded before every test.
pattern!(
    RUNS_BY_ITSELF,
    r"(?x)(?:^|/)(?i:(?:setup | conftest | build | noxfile | fabfile | tasks | manage | sitecustomize | usercustomize | conanfile
    | extconf | gulpfile | gruntfile | jakefile | webpack | rollup | esbuild | instrumentation | prepare
    | install | (?:pre|post)(?:install|build|pack|publish|test))(?:[._-][^/]*)?\.[a-z0-9]+)$
    | (?:^|/)[^/]*(?i:[._-](?:setup|teardown|config|preload|bootstrap|register|loader|plugin|rc)(?:[._-][^/]*)?\.[a-z0-9]+)$
    | (?:^|/)(?:[^/]*[a-z])?(?:[Ss]etup|[Tt]eardown)(?:Tests?|Files?|Env|AfterEnv)?\.[a-z0-9]+$ | (?:^|/)[^/]*rc\.[a-z0-9]+$
    | (?:^|/)(?i:macros?|[a-z0-9_-]*-macros?|plugins?|loaders?|tooling|build|configs?|ci)/"
);
// The only files that can be low risk. A new kind, a hidden file and source outside a source folder are left to a person,
// because a list of dangerous names is never complete.
pattern!(
    PROSE,
    r"(?ix)\.(?:md|rst)$ | (?:^|/)docs?/.*\.txt$ | (?:^|/)(?:LICENSE|CHANGELOG|README)(?:\.txt)?$"
);
pattern!(STYLE, r"(?i)\.(?:css|scss|less)$");
pattern!(
    TRANSLATION,
    r"(?i)\.pot?$|(?:^|/)(?:locales?|i18n|messages|translations)/.*\.(?:json|ftl|strings)$"
);
pattern!(
    SOURCE,
    r"(?ix)(?:^|/)(?:src | sources? | app | lib | components | features | pages | routes | views | internal | pkg | cmd | tests? | __tests__
    | spec | specs | __mocks__ | mocks | __fixtures__ | fixtures | __snapshots__)/.*\.(?:[cm]?[jt]sx? | html? | vue | svelte | astro | mdx
    | rs | go | py | rb | java | kt | swift | m | c | h | cc | cpp | hpp | cs | php | ex | exs | dart | lua | snap)$"
);
pattern!(
    TEST,
    r"(?i)(?:^|/)[^/]+(?:\.(?:test|spec)\.[cm]?[jt]sx?|_test\.(?:go|py|rb)|_spec\.rb)$|(?:^|/)test_[^/]+\.py$"
);
pattern!(HIDDEN, r"(?:^|/)\.");
pattern!(
    PICTURE,
    r"(?i)\.(?:png|jpe?g|gif|webp|avif|ico|woff2?|svg)$"
);

#[derive(Default)]
struct Found(Vec<Risk>);

impl Found {
    fn add(&mut self, rule: RiskRule, path: &str) {
        match self.0.iter_mut().find(|risk| risk.rule == rule) {
            // Two reasons for one file are one file.
            Some(risk) if risk.path.as_deref() == Some(path) => {}
            Some(risk) => risk.count += 1,
            None => self.0.push(Risk {
                rule,
                path: Some(path.to_string()),
                count: 1,
            }),
        }
    }
}

fn is_plain(path: &str) -> bool {
    !HIDDEN.is_match(path)
        && [&PROSE, &STYLE, &TRANSLATION, &SOURCE, &TEST, &PICTURE]
            .iter()
            .any(|kind| kind.is_match(path))
}

fn rules_by_path(path: &str, found: &mut Found) {
    let name = name_of(path);
    let is_code_path = !path.to_lowercase().ends_with(".md");
    let checks: [(RiskRule, bool); 9] = [
        (RiskRule::Secret, is_secret_name(name)),
        (RiskRule::AgentRules, AGENT_RULES.is_match(path)),
        (RiskRule::Ci, is_ci(path)),
        (RiskRule::Auth, is_code_path && AUTH_PATH.is_match(path)),
        (
            RiskRule::Payment,
            is_code_path && PAYMENT_PATH.is_match(path),
        ),
        (RiskRule::Migration, MIGRATION.is_match(path)),
        (RiskRule::Dependencies, DEPENDENCIES.is_match(path)),
        (
            RiskRule::BuildConfig,
            CONFIG_NAME.is_match(name)
                || BUILD_CONFIG.is_match(path)
                || (!PROSE.is_match(path) && RUNS_BY_ITSELF.is_match(path)),
        ),
        (RiskRule::UnknownKind, !is_plain(path)),
    ];
    let is_named = checks[..8].iter().any(|(_, holds)| *holds);
    for (rule, holds) in checks {
        // A lockfile is a dependency, not a file nobody knows.
        if holds && !(rule == RiskRule::UnknownKind && is_named) {
            found.add(rule, path);
        }
    }
}

fn rules_by_mode(head: &str, path: &str, found: &mut Found) -> bool {
    let fields: Vec<&str> = head.trim_start_matches(':').split(' ').collect();
    let (before, after) = (
        fields.first().copied().unwrap_or(""),
        fields.get(1).copied().unwrap_or(""),
    );
    if [before, after].contains(&"160000") || path == ".gitmodules" {
        found.add(RiskRule::Submodule, path);
    }
    let is_link = [before, after].contains(&"120000");
    let turned_executable = after == "100755" && before != "100755";
    if is_link || turned_executable {
        found.add(RiskRule::FileMode, path);
    }
    let is_deleted = fields.last().is_some_and(|status| status.starts_with('D'));
    if is_deleted {
        found.add(RiskRule::Deletion, path);
    }
    is_deleted
}

fn rules_by_text(path: &str, diff: &str, found: &mut Found) {
    let is_prose = path.to_lowercase().ends_with(".md") || path.to_lowercase().ends_with(".po");
    for line in diff.lines() {
        let Some(sign) = line.chars().next().filter(|sign| matches!(sign, '+' | '-')) else {
            continue;
        };
        if line.starts_with("+++ ") || line.starts_with("--- ") {
            continue;
        }
        let text = &line[1..];
        if sign == '+' && contains_secret(text) {
            found.add(RiskRule::Secret, path);
        }
        if is_prose {
            continue;
        }
        // A check that is taken out matters as much as one that is put in.
        if AUTH_TEXT.is_match(text) {
            found.add(RiskRule::Auth, path);
        }
        if PAYMENT_TEXT.is_match(text) {
            found.add(RiskRule::Payment, path);
        }
        if MIGRATION_TEXT.is_match(text) {
            found.add(RiskRule::Migration, path);
        }
    }
}

// Rules, not an opinion: the same change always gets the same answer. An empty list means low risk.
fn risks(root: &Path, from: &str, commit: &str) -> AppResult<Vec<Risk>> {
    let compared = Compared::between(root, from, commit)?;
    let mut found = Found::default();
    let raw = compared.diff(&["--raw", "-z", "--no-renames"], &[])?;
    let raw = String::from_utf8_lossy(&raw).into_owned();
    let mut fields = raw.split('\0');
    let mut paths: Vec<(String, bool)> = Vec::new();
    while let (Some(head), Some(path)) = (fields.next(), fields.next()) {
        let is_deleted = rules_by_mode(head, path, &mut found);
        rules_by_path(path, &mut found);
        paths.push((path.to_string(), is_deleted));
    }
    let stats = compared.diff(&["--numstat", "-z", "--no-renames"], &[])?;
    let mut lines = 0;
    for file in parse_numstat(&String::from_utf8_lossy(&stats)) {
        match (file.added, file.removed) {
            (Some(added), Some(removed)) => lines += added + removed,
            _ if PICTURE.is_match(&file.path) => {}
            _ => found.add(RiskRule::UnknownKind, &file.path),
        }
    }
    let is_large = lines > MAX_LINES || paths.len() > MAX_CHANGED_FILES;
    let mut scanned = 0;
    for (path, _) in paths.iter().filter(|(path, _)| !PICTURE.is_match(path)) {
        if scanned > MAX_SCAN_BYTES {
            break;
        }
        let literal = format!(":(top,literal){path}");
        let diff = compared.diff(&["-U0", "--text", "--no-renames"], &[&literal])?;
        scanned += diff.len();
        rules_by_text(path, &String::from_utf8_lossy(&diff), &mut found);
    }
    let mut found = found.0;
    if is_large || scanned > MAX_SCAN_BYTES {
        found.push(Risk {
            rule: RiskRule::Size,
            path: None,
            count: usize::try_from(lines).unwrap_or(usize::MAX),
        });
    }
    found.sort_by_key(|risk| risk.rule);
    Ok(found)
}

#[tauri::command]
pub async fn job_risk(
    root: String,
    from: String,
    commit: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<Risk>> {
    probe.require().await?;
    blocking(move || risks(Path::new(&root), &from, &commit)).await
}

#[cfg(test)]
mod tests {
    use super::super::repo::testing::*;
    use super::*;

    fn rules_of(before: &[(&str, &str)], change: impl FnOnce(&Path)) -> Vec<RiskRule> {
        let mut files = vec![("src/a.ts", "const a = 1\n")];
        files.extend(before);
        let repo = Repo::new(&files);
        let dir = repo.job("x", "main");
        change(&dir);
        commit_all(&dir, "x");
        risks(&repo.root(), &repo.tip("main"), &repo.tip("job/x"))
            .unwrap()
            .into_iter()
            .map(|risk| risk.rule)
            .collect()
    }

    fn rules(files: &[(&str, &str)]) -> Vec<RiskRule> {
        rules_of(&[], |dir| write(dir, files))
    }

    #[test]
    fn a_small_change_to_known_files_is_low_risk() {
        assert_eq!(
            rules(&[
                ("src/a.ts", "const a = 2\n"),
                (
                    "src/b.test.tsx",
                    "it('adds', () => expect(1 + 1).toBe(2))\n"
                ),
                ("src/locales/de/messages.po", "msgid \"Save\"\n"),
                ("docs/guide.md", "How to sign in with your password.\n"),
                ("README.md", "Hello\n"),
            ]),
            []
        );
        for path in [
            "packages/ui/src/button.tsx",
            "src/features/setup-guide/steps.ts",
            "src/builder.rs",
            "app/models/post.rb",
            "internal/list/list.go",
            "src/list_test.go",
            "tests/test_list.py",
            "math.test.ts",
            "src/theme.css",
            "docs/notes.txt",
            "docs/build.md",
            "src/__snapshots__/a.test.ts.snap",
            "src/locales/de.json",
        ] {
            assert_eq!(rules(&[(path, "x\n")]), [], "{path}");
        }
    }

    #[test]
    fn what_runs_by_itself_or_has_no_known_place_is_never_low_risk() {
        for path in [
            ".pnpmfile.cjs",
            ".babelrc.js",
            ".eslintrc.cjs",
            ".yarn/releases/yarn.cjs",
            "src/.hidden.ts",
            "setup.py",
            "build.rs",
            "crates/x/build.rs",
            "crates/x-macros/src/lib.rs",
            "tests/conftest.py",
            "src/setupTests.ts",
            "src/test/setup.ts",
            "test/globalSetup.ts",
            "src/test-setup.ts",
            "jest.setup.js",
            "src/instrumentation.ts",
            "noxfile.py",
            "gulpfile.mjs",
            "postinstall.js",
            "src/sitecustomize.py",
            "ext/x/extconf.rb",
            "babelrc.js",
            "index.js",
            "Rakefile",
            "Makefile",
            "justfile",
            "lib/tasks/a.rake",
            "constraints.txt",
            "src/a.json",
            "src/a.wasm",
        ] {
            assert_ne!(rules(&[(path, "x\n")]), [], "{path}");
        }
    }

    #[test]
    fn each_rule_holds_by_the_path() {
        for (path, rule) in [
            (".env.example", RiskRule::Secret),
            ("AGENTS.md", RiskRule::AgentRules),
            ("apps/x/CLAUDE.local.md", RiskRule::AgentRules),
            (".claude/settings.json", RiskRule::AgentRules),
            (".codex/config.toml", RiskRule::AgentRules),
            (".agents/skills/x/SKILL.md", RiskRule::AgentRules),
            (".mcp.json", RiskRule::AgentRules),
            (".github/workflows/ci.yml", RiskRule::Ci),
            (".husky/pre-commit", RiskRule::Ci),
            ("src/auth/index.ts", RiskRule::Auth),
            ("src/sign-in.tsx", RiskRule::Auth),
            ("src/middleware.ts", RiskRule::Auth),
            ("src/checkout/page.tsx", RiskRule::Payment),
            ("db/migrations/001.ts", RiskRule::Migration),
            ("seed.sql", RiskRule::Migration),
            ("package.json", RiskRule::Dependencies),
            ("pnpm-lock.yaml", RiskRule::Dependencies),
            ("Cargo.lock", RiskRule::Dependencies),
            ("vendor/x.js", RiskRule::Dependencies),
            ("vite.config.ts", RiskRule::BuildConfig),
            ("tsconfig.json", RiskRule::BuildConfig),
            ("Dockerfile", RiskRule::BuildConfig),
            ("scripts/release.mjs", RiskRule::BuildConfig),
            (".gitattributes", RiskRule::BuildConfig),
            ("data/list.json", RiskRule::UnknownKind),
            ("src/thing.xyz", RiskRule::UnknownKind),
            ("Whatever", RiskRule::UnknownKind),
        ] {
            let found = rules(&[(path, "x\n")]);
            assert!(found.contains(&rule), "{path}: {found:?}");
        }
    }

    #[test]
    fn what_a_file_says_counts_too() {
        for (text, rule) in [
            ("const key = 'AKIAIOSFODNN7EXAMPLE'\n", RiskRule::Secret),
            ("if (!user.isAdmin) return\n", RiskRule::Auth),
            ("await stripe.charges.create()\n", RiskRule::Payment),
            ("db.run('DROP TABLE users')\n", RiskRule::Migration),
        ] {
            assert_eq!(rules(&[("src/b.ts", text)]), [rule], "{text}");
        }
        let taken_out = rules_of(&[("src/c.ts", "requirePermission()\nrun()\n")], |dir| {
            write(dir, &[("src/c.ts", "run()\n")]);
        });
        assert_eq!(taken_out, [RiskRule::Auth]);
    }

    #[test]
    fn deletions_size_links_and_binaries_are_seen() {
        let deleted = rules_of(&[("src/old.ts", "1\n")], |dir| {
            std::fs::remove_file(dir.join("src/old.ts")).unwrap();
        });
        assert_eq!(deleted, [RiskRule::Deletion]);
        let long = "const a = 1\n".repeat(301);
        assert_eq!(rules(&[("src/b.ts", &long)]), [RiskRule::Size]);
        let many: Vec<String> = (0..13).map(|index| format!("src/{index}.ts")).collect();
        let many: Vec<_> = many.iter().map(|path| (path.as_str(), "1\n")).collect();
        assert_eq!(rules(&many), [RiskRule::Size]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::{PermissionsExt, symlink};
            let link = rules_of(&[], |dir| {
                symlink("/etc/hosts", dir.join("src/l.ts")).unwrap()
            });
            assert_eq!(link, [RiskRule::FileMode]);
            let run = rules_of(&[], |dir| {
                let mode = std::fs::Permissions::from_mode(0o755);
                std::fs::set_permissions(dir.join("src/a.ts"), mode).unwrap();
            });
            assert_eq!(run, [RiskRule::FileMode]);
        }
        let binary = rules_of(&[], |dir| {
            std::fs::write(dir.join("src/b.ts"), [0, 1, 2, 0, 255]).unwrap();
        });
        assert_eq!(binary, [RiskRule::UnknownKind]);
    }

    #[test]
    fn an_attribute_in_the_change_hides_nothing() {
        let found = rules(&[
            (".gitattributes", "*.ts -diff\n"),
            ("src/b.ts", "const key = 'AKIAIOSFODNN7EXAMPLE'\n"),
        ]);
        assert!(found.contains(&RiskRule::Secret), "{found:?}");
    }
}
