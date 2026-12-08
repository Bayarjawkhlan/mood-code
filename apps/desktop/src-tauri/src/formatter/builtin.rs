use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};

use super::download;
use super::prettier::{PRETTIER_EXTENSIONS, project_dirs};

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
}

pub const TOOLS: [Tool; 10] = [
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
];

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum ToolKind {
    Bundled,
    Download,
    Toolchain,
}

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
        }
    }

    pub fn kind(self) -> ToolKind {
        match self {
            Self::Prettier => ToolKind::Bundled,
            Self::Ruff | Self::GoogleJavaFormat | Self::ClangFormat | Self::Shfmt => {
                ToolKind::Download
            }
            Self::Rustfmt | Self::Gofmt | Self::Csharpier | Self::SwiftFormat | Self::Ktlint => {
                ToolKind::Toolchain
            }
        }
    }

    fn binary(self) -> Option<&'static str> {
        match self {
            Self::Prettier => None,
            Self::Ruff => Some("ruff"),
            Self::Rustfmt => Some("rustfmt"),
            Self::Gofmt => Some("gofmt"),
            Self::GoogleJavaFormat => Some("google-java-format"),
            Self::ClangFormat => Some("clang-format"),
            Self::Csharpier => Some("csharpier"),
            Self::SwiftFormat => Some("swift-format"),
            Self::Ktlint => Some("ktlint"),
            Self::Shfmt => Some("shfmt"),
        }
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
            _ => None,
        }
    }

    // ktlint exits 1 when it reformatted the text but violations it cannot fix remain.
    pub fn succeeded(self, code: Option<i32>) -> bool {
        match self {
            Self::Ktlint => matches!(code, Some(0 | 1)),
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
        }
    }
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Managed,
    System,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub path: PathBuf,
    pub source: Source,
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

pub struct Locator {
    pub managed: PathBuf,
    pub dirs: Vec<PathBuf>,
    // Xcode 16+ ships swift-format inside its toolchain, off the PATH.
    pub use_xcrun: bool,
}

impl Locator {
    pub fn new(managed: PathBuf) -> Self {
        Self {
            managed,
            dirs: system_dirs(),
            use_xcrun: cfg!(target_os = "macos"),
        }
    }

    pub fn managed_binary(&self, tool: Tool) -> Option<PathBuf> {
        let release = download::release(tool)?;
        let path = download::binary_path(&self.managed, release);
        is_executable(&path).then_some(path)
    }

    pub fn system_binary(&self, tool: Tool) -> Option<PathBuf> {
        let binary = tool.binary()?;
        self.dirs
            .iter()
            .map(|dir| dir.join(binary))
            .find(|file| is_executable(file))
            .or_else(|| {
                (tool == Tool::SwiftFormat && self.use_xcrun)
                    .then(xcrun_swift_format)
                    .flatten()
            })
    }

    pub fn locate(&self, tool: Tool) -> Option<Found> {
        if let Some(path) = self.managed_binary(tool) {
            return Some(Found {
                path,
                source: Source::Managed,
            });
        }
        self.system_binary(tool).map(|path| Found {
            path,
            source: Source::System,
        })
    }
}

// `xcrun` without developer tools opens an install dialog, so it is asked only when a developer folder is set.
fn xcrun_swift_format() -> Option<PathBuf> {
    let quiet = |program: &str, args: &[&str]| {
        std::process::Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .filter(|output| output.status.success())
    };
    quiet("/usr/bin/xcode-select", &["-p"])?;
    let output = quiet("/usr/bin/xcrun", &["--find", "swift-format"])?;
    let path = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    is_executable(&path).then_some(path)
}

// gofmt has no version flag; the `go` binary beside it reports the toolchain's.
pub fn version_command(tool: Tool, path: &Path) -> (PathBuf, Vec<&'static str>) {
    if tool == Tool::Gofmt
        && let Some(go) = path.parent().map(|dir| dir.join("go"))
        && is_executable(&go)
    {
        return (go, vec!["version"]);
    }
    (path.to_path_buf(), vec!["--version"])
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
            ("txt", None),
            ("", None),
        ];
        for (extension, tool) in cases {
            assert_eq!(Tool::for_extension(extension), tool, "{extension}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn mood_codes_own_copy_wins_over_the_path() {
        let project = Project::new();
        let system = project.executable("bin/shfmt");
        let locator = Locator {
            managed: project.root().join("formatters"),
            dirs: vec![project.root().join("bin")],
            use_xcrun: false,
        };
        assert_eq!(
            locator.locate(Tool::Shfmt),
            Some(Found {
                path: system,
                source: Source::System
            })
        );
        let release = download::release(Tool::Shfmt).unwrap();
        let managed = download::binary_path(&locator.managed, release);
        project.executable(
            managed
                .strip_prefix(project.root())
                .unwrap()
                .to_str()
                .unwrap(),
        );
        assert_eq!(
            locator.locate(Tool::Shfmt),
            Some(Found {
                path: managed,
                source: Source::Managed
            })
        );
        assert_eq!(locator.locate(Tool::Ktlint), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_is_not_executable_is_not_a_tool() {
        let project = Project::new();
        project.write("bin/ruff", "");
        let locator = Locator {
            managed: project.root().join("formatters"),
            dirs: vec![project.root().join("bin")],
            use_xcrun: false,
        };
        assert_eq!(locator.locate(Tool::Ruff), None);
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
