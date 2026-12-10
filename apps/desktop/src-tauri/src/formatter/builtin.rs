use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::prettier::{PRETTIER_EXTENSIONS, project_dirs};

pub const SCALAFMT_DEFAULT_CONFIG: &str = "version = 3.11.5\nrunner.dialect = scala3";

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Tool {
    Prettier,
    Ruff,
    Rustfmt,
    Gofmt,
    GoogleJavaFormat,
    ClangFormat,
    Csharpier,
    SwiftFormat,
    Ktlint,
    Shfmt,
    Rubocop,
    PhpCsFixer,
    DartFormat,
    Stylua,
    MixFormat,
    ZigFmt,
    Scalafmt,
    Ormolu,
    SqlFormatter,
    Taplo,
    TerraformFmt,
}

#[cfg(test)]
pub const TOOLS: [Tool; 21] = [
    Tool::Prettier,
    Tool::Ruff,
    Tool::Rustfmt,
    Tool::Gofmt,
    Tool::GoogleJavaFormat,
    Tool::ClangFormat,
    Tool::Csharpier,
    Tool::SwiftFormat,
    Tool::Ktlint,
    Tool::Shfmt,
    Tool::Rubocop,
    Tool::PhpCsFixer,
    Tool::DartFormat,
    Tool::Stylua,
    Tool::MixFormat,
    Tool::ZigFmt,
    Tool::Scalafmt,
    Tool::Ormolu,
    Tool::SqlFormatter,
    Tool::Taplo,
    Tool::TerraformFmt,
];

impl Tool {
    pub fn name(self) -> &'static str {
        match self {
            Self::Prettier => "Prettier",
            Self::Ruff => "Ruff",
            Self::Rustfmt => "rustfmt",
            Self::Gofmt => "gofmt",
            Self::GoogleJavaFormat => "google-java-format",
            Self::ClangFormat => "clang-format",
            Self::Csharpier => "CSharpier",
            Self::SwiftFormat => "swift-format",
            Self::Ktlint => "ktlint",
            Self::Shfmt => "shfmt",
            Self::Rubocop => "RuboCop",
            Self::PhpCsFixer => "PHP CS Fixer",
            Self::DartFormat => "dart format",
            Self::Stylua => "StyLua",
            Self::MixFormat => "mix format",
            Self::ZigFmt => "zig fmt",
            Self::Scalafmt => "scalafmt",
            Self::Ormolu => "Ormolu",
            Self::SqlFormatter => "sql-formatter",
            Self::Taplo => "Taplo",
            Self::TerraformFmt => "terraform fmt",
        }
    }

    // The language plugin and its tool that provide this formatter.
    pub fn plugin_tool(self) -> (&'static str, &'static str) {
        match self {
            Self::Prettier => ("typescript", "prettier"),
            Self::Ruff => ("python", "ruff"),
            Self::Rustfmt => ("rust", "rustfmt"),
            Self::Gofmt => ("go", "gofmt"),
            Self::GoogleJavaFormat => ("java", "google-java-format"),
            Self::ClangFormat => ("cpp", "clang-format"),
            Self::Csharpier => ("csharp", "csharpier"),
            Self::SwiftFormat => ("swift", "swift-format"),
            Self::Ktlint => ("kotlin", "ktlint"),
            Self::Shfmt => ("shell", "shfmt"),
            Self::Rubocop => ("ruby", "rubocop"),
            Self::PhpCsFixer => ("php", "php-cs-fixer"),
            Self::DartFormat => ("dart", "dart-format"),
            Self::Stylua => ("lua", "stylua"),
            Self::MixFormat => ("elixir", "mix-format"),
            Self::ZigFmt => ("zig", "zig-fmt"),
            Self::Scalafmt => ("scala", "scalafmt"),
            Self::Ormolu => ("haskell", "ormolu"),
            Self::SqlFormatter => ("sql", "sql-formatter"),
            Self::Taplo => ("toml", "taplo"),
            Self::TerraformFmt => ("terraform", "terraform-fmt"),
        }
    }

    // The plugin whose choice decides whether this tool formats `path`. Prettier belongs to each installable plugin
    // that lists it for its file types, and to TypeScript/JavaScript for the rest.
    pub fn owner(self, path: &Path) -> &'static str {
        let (plugin, tool) = self.plugin_tool();
        if self != Self::Prettier {
            return plugin;
        }
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy())
            .unwrap_or_default();
        crate::plugins::catalog::for_file(&name)
            .filter(|found| !found.is_planned() && found.tool(tool).is_some())
            .map_or(plugin, |found| found.id)
    }

    pub fn for_extension(extension: &str) -> Option<Self> {
        if PRETTIER_EXTENSIONS.contains(&extension) {
            return Some(Self::Prettier);
        }
        match extension {
            "py" | "pyi" => Some(Self::Ruff),
            "rs" => Some(Self::Rustfmt),
            "go" => Some(Self::Gofmt),
            "java" => Some(Self::GoogleJavaFormat),
            "c" | "h" | "cc" | "cpp" | "cxx" | "c++" | "hh" | "hpp" | "hxx" | "h++" => {
                Some(Self::ClangFormat)
            }
            "cs" => Some(Self::Csharpier),
            "swift" => Some(Self::SwiftFormat),
            "kt" | "kts" => Some(Self::Ktlint),
            "sh" | "bash" | "bats" | "ksh" | "mksh" => Some(Self::Shfmt),
            "rb" | "rake" | "gemspec" | "ru" => Some(Self::Rubocop),
            "php" => Some(Self::PhpCsFixer),
            "dart" => Some(Self::DartFormat),
            "lua" => Some(Self::Stylua),
            "ex" | "exs" => Some(Self::MixFormat),
            "zig" => Some(Self::ZigFmt),
            "scala" | "sc" | "sbt" => Some(Self::Scalafmt),
            "hs" => Some(Self::Ormolu),
            "sql" => Some(Self::SqlFormatter),
            "toml" => Some(Self::Taplo),
            "tf" | "tfvars" => Some(Self::TerraformFmt),
            _ => None,
        }
    }

    // ktlint and RuboCop exit 1 when they reformatted the text but offenses they cannot fix remain.
    pub fn succeeded(self, code: Option<i32>) -> bool {
        match self {
            Self::Ktlint | Self::Rubocop => matches!(code, Some(0 | 1)),
            _ => code == Some(0),
        }
    }

    pub fn args(self, root: &Path, path: &Path) -> Vec<OsString> {
        let file = path.as_os_str().to_owned();
        match self {
            Self::Prettier | Self::Gofmt => Vec::new(),
            Self::Ruff => vec!["format".into(), "--stdin-filename".into(), file, "-".into()],
            Self::Rustfmt => vec![
                "--emit".into(),
                "stdout".into(),
                "--edition".into(),
                rust_edition(root, path).into(),
            ],
            Self::GoogleJavaFormat => vec!["-".into()],
            Self::ClangFormat => {
                let mut flag = OsString::from("--assume-filename=");
                flag.push(&file);
                vec![flag]
            }
            Self::Csharpier => vec!["format".into(), "--stdin-path".into(), file],
            Self::SwiftFormat => vec![
                "format".into(),
                "--assume-filename".into(),
                file,
                "-".into(),
            ],
            Self::Ktlint => vec![
                "--format".into(),
                "--stdin".into(),
                "--stdin-path".into(),
                file,
                "--log-level=none".into(),
            ],
            Self::Shfmt => vec!["--filename".into(), file],
            Self::Rubocop => vec![
                "--autocorrect".into(),
                "--stderr".into(),
                "--format".into(),
                "quiet".into(),
                "--stdin".into(),
                file,
            ],
            Self::PhpCsFixer => vec![
                "fix".into(),
                "--quiet".into(),
                "--using-cache=no".into(),
                "-".into(),
            ],
            Self::DartFormat => vec!["format".into(), "--stdin-name".into(), file],
            Self::Stylua => vec!["--stdin-filepath".into(), file, "-".into()],
            Self::MixFormat => vec!["format".into(), "--stdin-filename".into(), file, "-".into()],
            Self::ZigFmt => vec!["fmt".into(), "--stdin".into()],
            Self::Scalafmt => {
                let mut args: Vec<OsString> = vec![
                    "--stdin".into(),
                    "--assume-filename".into(),
                    file,
                    "--quiet".into(),
                ];
                // The native scalafmt refuses to run without a config naming its own version.
                if !project_dirs(root, path).any(|dir| dir.join(".scalafmt.conf").is_file()) {
                    args.extend(["--config-str".into(), SCALAFMT_DEFAULT_CONFIG.into()]);
                }
                args
            }
            Self::Ormolu => vec!["--stdin-input-file".into(), file],
            Self::SqlFormatter => Vec::new(),
            Self::Taplo => vec!["fmt".into(), "--stdin-filepath".into(), file, "-".into()],
            Self::TerraformFmt => vec!["fmt".into(), "-no-color".into(), "-".into()],
        }
    }
}

pub fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

// GUI apps get a thin PATH, and a tool installed while the app runs is not on the PATH read at startup.
pub fn system_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.extend(
            [".local/bin", ".cargo/bin", "go/bin", ".dotnet/tools"]
                .iter()
                .map(|dir| home.join(dir)),
        );
    }
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/local/go/bin",
            "/opt/homebrew/opt/go/bin",
        ]
        .iter()
        .map(PathBuf::from),
    );
    dirs
}

pub fn parse_version(output: &str) -> Option<String> {
    let pattern = regex::Regex::new(r"\d+\.\d+(?:\.\d+)?").ok()?;
    pattern.find(output).map(|found| found.as_str().to_owned())
}

#[derive(Debug, PartialEq)]
enum ManifestEdition {
    Set(String),
    FromWorkspace,
    PackageDefault,
    NoPackage,
}

fn manifest_edition(manifest: &toml::Table) -> ManifestEdition {
    let Some(package) = manifest.get("package").and_then(toml::Value::as_table) else {
        return ManifestEdition::NoPackage;
    };
    match package.get("edition") {
        Some(toml::Value::String(edition)) => ManifestEdition::Set(edition.clone()),
        Some(toml::Value::Table(table))
            if table.get("workspace").and_then(toml::Value::as_bool) == Some(true) =>
        {
            ManifestEdition::FromWorkspace
        }
        _ => ManifestEdition::PackageDefault,
    }
}

fn workspace_edition(manifest: &toml::Table) -> Option<String> {
    manifest
        .get("workspace")?
        .get("package")?
        .get("edition")?
        .as_str()
        .map(str::to_owned)
}

fn rust_edition(root: &Path, path: &Path) -> String {
    let mut wants_workspace = false;
    for dir in project_dirs(root, path) {
        let Some(manifest) = std::fs::read_to_string(dir.join("Cargo.toml"))
            .ok()
            .and_then(|text| text.parse::<toml::Table>().ok())
        else {
            continue;
        };
        if wants_workspace {
            if let Some(edition) = workspace_edition(&manifest) {
                return edition;
            }
            continue;
        }
        match manifest_edition(&manifest) {
            ManifestEdition::Set(edition) => return edition,
            // Cargo treats a package without an `edition` key as 2015.
            ManifestEdition::PackageDefault => return "2015".into(),
            ManifestEdition::FromWorkspace => {
                if let Some(edition) = workspace_edition(&manifest) {
                    return edition;
                }
                wants_workspace = true;
            }
            ManifestEdition::NoPackage => {}
        }
    }
    "2021".into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::formatter::tests::Project;

    #[test]
    fn each_language_maps_to_its_tool() {
        let cases = [
            ("tsx", Some(Tool::Prettier)),
            ("yml", Some(Tool::Prettier)),
            ("py", Some(Tool::Ruff)),
            ("rs", Some(Tool::Rustfmt)),
            ("go", Some(Tool::Gofmt)),
            ("java", Some(Tool::GoogleJavaFormat)),
            ("hpp", Some(Tool::ClangFormat)),
            ("c", Some(Tool::ClangFormat)),
            ("cs", Some(Tool::Csharpier)),
            ("swift", Some(Tool::SwiftFormat)),
            ("kts", Some(Tool::Ktlint)),
            ("sh", Some(Tool::Shfmt)),
            ("rb", Some(Tool::Rubocop)),
            ("php", Some(Tool::PhpCsFixer)),
            ("dart", Some(Tool::DartFormat)),
            ("lua", Some(Tool::Stylua)),
            ("ex", Some(Tool::MixFormat)),
            ("exs", Some(Tool::MixFormat)),
            ("zig", Some(Tool::ZigFmt)),
            ("scala", Some(Tool::Scalafmt)),
            ("sbt", Some(Tool::Scalafmt)),
            ("hs", Some(Tool::Ormolu)),
            ("sql", Some(Tool::SqlFormatter)),
            ("toml", Some(Tool::Taplo)),
            ("tf", Some(Tool::TerraformFmt)),
            ("tfvars", Some(Tool::TerraformFmt)),
            ("md", Some(Tool::Prettier)),
            ("markdown", Some(Tool::Prettier)),
            ("dockerfile", None),
            ("txt", None),
            ("", None),
        ];
        for (extension, tool) in cases {
            assert_eq!(Tool::for_extension(extension), tool, "{extension}");
        }
    }

    #[test]
    fn versions_are_read_from_each_tools_banner() {
        assert_eq!(parse_version("ruff 0.17.6").as_deref(), Some("0.17.6"));
        assert_eq!(parse_version("v3.15.0\n").as_deref(), Some("3.15.0"));
        assert_eq!(
            parse_version("go version go1.24.2 darwin/arm64").as_deref(),
            Some("1.24.2")
        );
        assert_eq!(
            parse_version("rustfmt 1.8.0-stable (abc 2025-01-01)").as_deref(),
            Some("1.8.0")
        );
        assert_eq!(parse_version("no version here"), None);
    }

    #[test]
    fn every_formatter_belongs_to_a_catalog_tool_with_the_formatter_role() {
        for tool in TOOLS {
            let (plugin, id) = tool.plugin_tool();
            let found = crate::plugins::catalog::plugin(plugin)
                .and_then(|plugin| plugin.tool(id))
                .unwrap_or_else(|| panic!("{tool:?}"));
            assert!(
                found
                    .roles
                    .contains(&crate::plugins::catalog::Role::Formatter)
            );
        }
    }

    #[test]
    fn scalafmt_gets_a_config_only_when_the_project_has_none() {
        let project = Project::new();
        let file = project.root().join("src/Main.scala");
        let has_default = |args: Vec<OsString>| args.contains(&SCALAFMT_DEFAULT_CONFIG.into());
        assert!(has_default(Tool::Scalafmt.args(project.root(), &file)));
        project.write(".scalafmt.conf", "version = 3.11.5\n");
        assert!(!has_default(Tool::Scalafmt.args(project.root(), &file)));
    }

    #[test]
    fn scalafmt_default_config_names_the_pinned_version() {
        let plugin = crate::plugins::catalog::plugin("scala").unwrap();
        let crate::plugins::catalog::Install::Download(download) =
            &plugin.tool("scalafmt").unwrap().install
        else {
            panic!("scalafmt is not downloaded");
        };
        let version = download.releases().next().unwrap().version;
        assert!(SCALAFMT_DEFAULT_CONFIG.starts_with(&format!("version = {version}\n")));
    }

    #[test]
    fn ktlint_accepts_exit_one() {
        assert!(Tool::Ktlint.succeeded(Some(1)));
        assert!(!Tool::Ktlint.succeeded(Some(3)));
        assert!(!Tool::Shfmt.succeeded(Some(1)));
        assert!(!Tool::Shfmt.succeeded(None));
    }

    #[test]
    fn rust_edition_comes_from_the_nearest_package() {
        let project = Project::new();
        project.write(
            "Cargo.toml",
            "[package]\nname = \"a\"\nedition = \"2024\"\n",
        );
        let file = project.root().join("src/main.rs");
        assert_eq!(rust_edition(project.root(), &file), "2024");
    }

    #[test]
    fn rust_edition_follows_workspace_inheritance() {
        let project = Project::new();
        project.write(
            "Cargo.toml",
            "[workspace]\nmembers = [\"crates/a\"]\n[workspace.package]\nedition = \"2024\"\n",
        );
        project.write(
            "crates/a/Cargo.toml",
            "[package]\nname = \"a\"\nedition.workspace = true\n",
        );
        let file = project.root().join("crates/a/src/lib.rs");
        assert_eq!(rust_edition(project.root(), &file), "2024");
    }

    #[test]
    fn rust_edition_defaults_to_2015_for_a_package_and_2021_without_one() {
        let project = Project::new();
        let file = project.root().join("src/main.rs");
        assert_eq!(rust_edition(project.root(), &file), "2021");
        project.write("Cargo.toml", "[package]\nname = \"a\"\n");
        assert_eq!(rust_edition(project.root(), &file), "2015");
    }
}
