use serde::Serialize;

use super::download::{Archive, Release};

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Language,
    IconTheme,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Formatter,
    LanguageServer,
    Linter,
    Icons,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Needs {
    Go,
    Rust,
    Jdk,
    Jdk21,
    Dotnet,
    Ruby,
    Php,
    Node,
    Xcode,
    Dart,
    Elixir,
    Zig,
    Coursier,
    Ghcup,
    Terraform,
}

// One build per platform the app ships on; None where the tool publishes no build for it.
#[derive(Debug)]
pub struct Download {
    pub mac_arm: Option<Release>,
    pub mac_intel: Option<Release>,
    pub windows: Option<Release>,
    pub linux: Option<Release>,
}

impl Download {
    pub const fn everywhere(release: Release) -> Self {
        Self {
            mac_arm: Some(release),
            mac_intel: Some(release),
            windows: Some(release),
            linux: Some(release),
        }
    }

    pub fn release(&self) -> Option<&Release> {
        if cfg!(target_os = "macos") {
            if cfg!(target_arch = "aarch64") {
                self.mac_arm.as_ref()
            } else {
                self.mac_intel.as_ref()
            }
        } else if cfg!(target_arch = "x86_64") {
            if cfg!(windows) {
                self.windows.as_ref()
            } else if cfg!(target_os = "linux") {
                self.linux.as_ref()
            } else {
                None
            }
        } else {
            None
        }
    }

    pub fn releases(&self) -> impl Iterator<Item = &Release> {
        [&self.mac_arm, &self.mac_intel, &self.windows, &self.linux]
            .into_iter()
            .flatten()
    }
}

#[derive(Debug)]
#[allow(
    clippy::large_enum_variant,
    reason = "static catalog data, never moved"
)]
pub enum Install {
    Bundled,
    Download(Download),
    // A pinned dependency tree from `npm/<lock>.json`; `entry` is the script Node runs.
    Npm {
        lock: &'static str,
        entry: &'static str,
    },
    // Installed by the language's own installer, shown and run in a terminal tab.
    Toolchain {
        commands: &'static [&'static str],
        uninstall: &'static str,
    },
    // Ships with the language or Xcode; nothing to install on its own.
    System,
    // Listed as Coming soon, not installable yet.
    #[expect(
        dead_code,
        reason = "every catalog tool installs today; a new language can be listed before its tools do"
    )]
    Planned,
}

#[derive(Debug)]
pub struct Tool {
    pub id: &'static str,
    pub name: &'static str,
    pub roles: &'static [Role],
    pub install: Install,
    pub needs: Option<Needs>,
    // The executable's name on the PATH, for tools found on the system.
    pub binary: &'static str,
}

#[derive(Debug)]
pub struct Plugin {
    pub id: &'static str,
    pub name: &'static str,
    pub category: Category,
    pub wave: u8,
    pub extensions: &'static [&'static str],
    pub file_names: &'static [&'static str],
    pub tools: &'static [Tool],
}

impl Plugin {
    // A language stays Coming soon until every one of its tools can be installed.
    pub fn is_planned(&self) -> bool {
        self.tools
            .iter()
            .any(|tool| matches!(tool.install, Install::Planned))
    }

    pub fn tool(&self, id: &str) -> Option<&'static Tool> {
        let tools: &'static [Tool] = self.tools;
        tools.iter().find(|tool| tool.id == id)
    }
}

const F: &[Role] = &[Role::Formatter];
const LS: &[Role] = &[Role::LanguageServer];
const LINT: &[Role] = &[Role::Linter];
const F_LINT: &[Role] = &[Role::Formatter, Role::Linter];
const LS_LINT: &[Role] = &[Role::LanguageServer, Role::Linter];
const F_LS: &[Role] = &[Role::Formatter, Role::LanguageServer];
const ICONS: &[Role] = &[Role::Icons];

#[allow(clippy::too_many_arguments, reason = "one argument per Release field")]
const fn release(
    name: &'static str,
    version: &'static str,
    dir: &'static str,
    binary: &'static str,
    url: &'static str,
    sha256: &'static str,
    size: u64,
    archive: Archive,
) -> Release {
    Release {
        name,
        version,
        dir,
        binary,
        url,
        sha256,
        size,
        archive,
    }
}

// One bundled Prettier formats every language it knows; each plugin that lists it owns its own file types.
const PRETTIER: Tool = Tool {
    id: "prettier",
    name: "Prettier",
    roles: F,
    install: Install::Bundled,
    needs: None,
    binary: "",
};

const fn system(
    id: &'static str,
    name: &'static str,
    roles: &'static [Role],
    needs: Needs,
    binary: &'static str,
) -> Tool {
    Tool {
        id,
        name,
        roles,
        install: Install::System,
        needs: Some(needs),
        binary,
    }
}

const fn downloaded(
    id: &'static str,
    name: &'static str,
    roles: &'static [Role],
    download: Download,
    binary: &'static str,
) -> Tool {
    Tool {
        id,
        name,
        roles,
        install: Install::Download(download),
        needs: None,
        binary,
    }
}

const fn toolchain(
    id: &'static str,
    name: &'static str,
    roles: &'static [Role],
    needs: Needs,
    commands: &'static [&'static str],
    uninstall: &'static str,
) -> Tool {
    Tool {
        id,
        name,
        roles,
        install: Install::Toolchain {
            commands,
            uninstall,
        },
        needs: Some(needs),
        binary: id,
    }
}

const fn npm(
    id: &'static str,
    name: &'static str,
    roles: &'static [Role],
    lock: &'static str,
    entry: &'static str,
) -> Tool {
    Tool {
        id,
        name,
        roles,
        install: Install::Npm { lock, entry },
        needs: Some(Needs::Node),
        binary: "",
    }
}

// Macros rather than const fns: a struct literal extends the borrowed tool arrays to 'static.
macro_rules! language {
    ($id:expr, $name:expr, $wave:expr, $extensions:expr, $file_names:expr, $tools:expr $(,)?) => {
        Plugin {
            id: $id,
            name: $name,
            category: Category::Language,
            wave: $wave,
            extensions: $extensions,
            file_names: $file_names,
            tools: $tools,
        }
    };
}

macro_rules! icon_theme {
    ($id:expr, $name:expr, $wave:expr, $tools:expr $(,)?) => {
        Plugin {
            id: $id,
            name: $name,
            category: Category::IconTheme,
            wave: $wave,
            extensions: &[],
            file_names: &[],
            tools: $tools,
        }
    };
}

// Checksums are the ones each source publishes (GitHub asset digests, PyPI, HashiCorp `SHA256SUMS`, Eclipse and
// JetBrains `.sha256` files) unless a note says otherwise;
// bump version, url, size and sha256 together. npm trees come from `pnpm --filter @mood-code/desktop plugins:npm`.
pub static CATALOG: &[Plugin] = &[
    language!(
        "typescript",
        "TypeScript/JavaScript",
        1,
        &["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
        &[],
        &[
            PRETTIER,
            Tool {
                id: "typescript-language-server",
                name: "TypeScript server",
                roles: LS,
                install: Install::Download(Download::everywhere(
                    crate::lsp::resolve::SERVER_RELEASE
                )),
                needs: Some(Needs::Node),
                binary: "",
            },
            npm(
                "eslint",
                "ESLint",
                LINT,
                "vscode-langservers-extracted",
                "node_modules/vscode-langservers-extracted/bin/vscode-eslint-language-server",
            ),
        ],
    ),
    language!(
        "python",
        "Python",
        1,
        &["py", "pyi"],
        &[],
        &[
            Tool {
                id: "ruff",
                name: "Ruff",
                roles: F_LINT,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "Ruff",
                        "0.17.6",
                        "ruff",
                        "ruff",
                        "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-aarch64-apple-darwin.tar.gz",
                        "72a886253072cd1bb6a5978a33a5a7add848ee315a8b0f1589f164a11c26328d",
                        9_496_139,
                        Archive::TarGz("ruff-aarch64-apple-darwin/ruff"),
                    )),
                    mac_intel: Some(release(
                        "Ruff",
                        "0.17.6",
                        "ruff",
                        "ruff",
                        "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-x86_64-apple-darwin.tar.gz",
                        "5e554db9c2663e1b84911446cab0a9fd4aa6d9a14dc751a4869d2f92209dcb70",
                        10_124_482,
                        Archive::TarGz("ruff-x86_64-apple-darwin/ruff"),
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "ruff",
            },
            npm(
                "pyright",
                "pyright",
                LS,
                "pyright",
                "node_modules/pyright/langserver.index.js",
            ),
        ],
    ),
    language!(
        "go",
        "Go",
        1,
        &["go"],
        &[],
        &[
            Tool {
                id: "gofmt",
                name: "gofmt",
                roles: F,
                install: Install::System,
                needs: Some(Needs::Go),
                binary: "gofmt",
            },
            toolchain(
                "gopls",
                "gopls",
                LS,
                Needs::Go,
                &["go install golang.org/x/tools/gopls@v0.24.0"],
                "rm \"$(go env GOPATH)/bin/gopls\"",
            ),
            Tool {
                id: "golangci-lint",
                name: "golangci-lint",
                roles: LINT,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "golangci-lint",
                        "2.16.0",
                        "golangci-lint",
                        "golangci-lint",
                        "https://github.com/golangci/golangci-lint/releases/download/v2.16.0/golangci-lint-2.16.0-darwin-arm64.tar.gz",
                        "8f3104e0d219eab74e020263cc3b7a19f5b8868bbf4778ccce2eaaa86bfe5bcf",
                        14_962_776,
                        Archive::TarGz("golangci-lint-2.16.0-darwin-arm64/golangci-lint"),
                    )),
                    mac_intel: Some(release(
                        "golangci-lint",
                        "2.16.0",
                        "golangci-lint",
                        "golangci-lint",
                        "https://github.com/golangci/golangci-lint/releases/download/v2.16.0/golangci-lint-2.16.0-darwin-amd64.tar.gz",
                        "7710ab59de86192b35ec8426689c2f872a76ee4bd9bb32d1b5250a46bcdbe073",
                        16_113_161,
                        Archive::TarGz("golangci-lint-2.16.0-darwin-amd64/golangci-lint"),
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: Some(Needs::Go),
                binary: "golangci-lint",
            },
        ],
    ),
    language!(
        "rust",
        "Rust",
        1,
        &["rs"],
        &[],
        &[
            toolchain(
                "rustfmt",
                "rustfmt",
                F,
                Needs::Rust,
                &["rustup component add rustfmt"],
                "rustup component remove rustfmt",
            ),
            Tool {
                id: "rust-analyzer",
                name: "rust-analyzer",
                roles: LS,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "rust-analyzer",
                        "2026-12-07",
                        "rust-analyzer",
                        "rust-analyzer",
                        "https://github.com/rust-lang/rust-analyzer/releases/download/2026-12-07/rust-analyzer-aarch64-apple-darwin.gz",
                        "47d30cff7d3437433e55f182fa60f44a5a71ae7133c177617140a59202adf2ae",
                        14_395_982,
                        Archive::Gz,
                    )),
                    mac_intel: Some(release(
                        "rust-analyzer",
                        "2026-12-07",
                        "rust-analyzer",
                        "rust-analyzer",
                        "https://github.com/rust-lang/rust-analyzer/releases/download/2026-12-07/rust-analyzer-x86_64-apple-darwin.gz",
                        "18a5a622ff6f14b01660d82636b5ea8fd65347099c0dddd10cf6876589c043da",
                        15_092_364,
                        Archive::Gz,
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: Some(Needs::Rust),
                binary: "",
            },
            Tool {
                id: "clippy",
                name: "clippy",
                roles: LINT,
                install: Install::Toolchain {
                    commands: &["rustup component add clippy"],
                    uninstall: "rustup component remove clippy",
                },
                needs: Some(Needs::Rust),
                binary: "cargo-clippy",
            },
        ],
    ),
    language!(
        "java",
        "Java",
        1,
        &["java"],
        &[],
        &[
            Tool {
                id: "google-java-format",
                name: "google-java-format",
                roles: F,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "google-java-format",
                        "2.0.0",
                        "google-java-format",
                        "google-java-format",
                        "https://github.com/google/google-java-format/releases/download/v2.0.0/google-java-format_darwin-arm64",
                        "04b13ad486bcc29ef64f7168c2d3eb330e73ae458610ba5bcf44f6018b655dc4",
                        31_549_264,
                        Archive::Binary,
                    )),
                    mac_intel: None,
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "google-java-format",
            },
            Tool {
                id: "jdtls",
                name: "Eclipse JDT LS",
                roles: LS_LINT,
                install: Install::Download(Download {
                    mac_arm: Some(JDTLS),
                    mac_intel: Some(JDTLS),
                    windows: None,
                    linux: None,
                }),
                needs: Some(Needs::Jdk21),
                binary: "",
            },
        ],
    ),
    language!(
        "kotlin",
        "Kotlin",
        1,
        &["kt", "kts"],
        &[],
        &[
            Tool {
                id: "ktlint",
                name: "ktlint",
                roles: F_LINT,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "ktlint",
                        "2.0.0",
                        "ktlint",
                        "ktlint",
                        "https://github.com/pinterest/ktlint/releases/download/2.0.0/ktlint_darwin-arm64",
                        "748018a66c540f79382e5977e0dac430b834d8c09e810424fa54afc489e2076d",
                        45_941_072,
                        Archive::Binary,
                    )),
                    mac_intel: Some(release(
                        "ktlint",
                        "2.0.0",
                        "ktlint",
                        "ktlint",
                        "https://github.com/pinterest/ktlint/releases/download/2.0.0/ktlint",
                        "863fb449dff3d682a28eef9d00efec86e7da80228a413a11d235eda7472478e5",
                        98_858_855,
                        Archive::Binary,
                    )),
                    windows: None,
                    linux: None,
                }),
                // The Intel build is a Java program; Apple silicon gets a native one.
                needs: if cfg!(target_arch = "aarch64") {
                    None
                } else {
                    Some(Needs::Jdk)
                },
                binary: "ktlint",
            },
            Tool {
                id: "kotlin-lsp",
                name: "Kotlin LSP",
                roles: LS,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "Kotlin LSP",
                        "0.0.162",
                        "kotlin-lsp",
                        "kotlin-lsp.sh",
                        "https://download.jetbrains.com/language-server/kotlin-server/271.3588.0/kotlin-server-0.0.162-mac-aarch64.vsix",
                        "90acb886dac18a0ea89a1768a2f701b0b6336da1770a0fac237bdde669fb950f",
                        368_128_479,
                        Archive::ZipTree("extension/server/"),
                    )),
                    mac_intel: Some(release(
                        "Kotlin LSP",
                        "0.0.162",
                        "kotlin-lsp",
                        "kotlin-lsp.sh",
                        "https://download.jetbrains.com/language-server/kotlin-server/271.3588.0/kotlin-server-0.0.162-mac-amd64.vsix",
                        "c8fdd9f4e123d2eabcfbb659bbdb700ab5a467f5d8d200369b870987d8cd0701",
                        369_897_694,
                        Archive::ZipTree("extension/server/"),
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "",
            },
        ],
    ),
    language!(
        "cpp",
        "C/C++",
        1,
        &[
            "c", "h", "cc", "cpp", "cxx", "c++", "hh", "hpp", "hxx", "h++"
        ],
        &[],
        &[
            Tool {
                id: "clang-format",
                name: "clang-format",
                roles: F,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "clang-format",
                        "23.1.5",
                        "clang-format",
                        "clang-format",
                        "https://files.pythonhosted.org/packages/0a/a9/3a17b3eac861ae4d67dd1bed59672028ac66007da056691553ab6cfa1be5/clang_format-23.1.5-py2.py3-none-macosx_11_0_arm64.whl",
                        "3fb740335d939dd02252cd5075050fc8858466b16cf9c1efa2f52da3baa816a7",
                        1_552_318,
                        Archive::Zip("clang_format/data/bin/clang-format"),
                    )),
                    mac_intel: Some(release(
                        "clang-format",
                        "23.1.5",
                        "clang-format",
                        "clang-format",
                        "https://files.pythonhosted.org/packages/61/b0/a1d8cd44d504469b4e11d39bb56b7201f8680cbf611d22c8aa3b29cc57fd/clang_format-23.1.5-py2.py3-none-macosx_10_9_x86_64.whl",
                        "32ec7498f9f1672dff2e65624cf317a1fd64e48a4f582d6c172d440c511bff00",
                        1_565_137,
                        Archive::Zip("clang_format/data/bin/clang-format"),
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "clang-format",
            },
            Tool {
                id: "clangd",
                name: "clangd",
                roles: LS_LINT,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "clangd",
                        "22.1.1",
                        "clangd",
                        "bin/clangd",
                        "https://files.pythonhosted.org/packages/da/78/c231701a2a90c332608f792427aa6deddc1c7fcea2c7feba5fcab1bb2312/clangd-22.1.1-py2.py3-none-macosx_11_0_arm64.whl",
                        "1e11c1797f57b74e834afbdb6b9b87695d4ef239109a94885d267d3596eafd67",
                        18_262_016,
                        Archive::ZipTree("clangd/data/"),
                    )),
                    mac_intel: Some(release(
                        "clangd",
                        "22.1.1",
                        "clangd",
                        "bin/clangd",
                        "https://files.pythonhosted.org/packages/d1/51/d475509496af0421c4625cd18182ed42759bd4d4386aef7a7d409efeef1b/clangd-22.1.1-py2.py3-none-macosx_10_13_x86_64.whl",
                        "8ee579fb05ba39806d557c9466d1e87379429b1ca198c99d670ad03c74400011",
                        18_971_390,
                        Archive::ZipTree("clangd/data/"),
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "clangd",
            },
        ],
    ),
    language!(
        "csharp",
        "C#",
        1,
        &["cs"],
        &[],
        &[
            toolchain(
                "csharpier",
                "CSharpier",
                F,
                Needs::Dotnet,
                &["dotnet tool install -g csharpier --version 1.4.2"],
                "dotnet tool uninstall -g csharpier",
            ),
            toolchain(
                "csharp-ls",
                "csharp-ls",
                LS_LINT,
                Needs::Dotnet,
                &["dotnet tool install -g csharp-ls --version 0.29.0"],
                "dotnet tool uninstall -g csharp-ls",
            ),
        ],
    ),
    language!(
        "swift",
        "Swift",
        1,
        &["swift"],
        &[],
        &[
            Tool {
                id: "swift-format",
                name: "swift-format",
                roles: F,
                install: Install::System,
                needs: Some(Needs::Xcode),
                binary: "swift-format",
            },
            Tool {
                id: "sourcekit-lsp",
                name: "sourcekit-lsp",
                roles: LS,
                install: Install::System,
                needs: Some(Needs::Xcode),
                binary: "sourcekit-lsp",
            },
            Tool {
                id: "swiftlint",
                name: "SwiftLint",
                roles: LINT,
                install: Install::Download(Download {
                    mac_arm: Some(SWIFTLINT),
                    mac_intel: Some(SWIFTLINT),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "swiftlint",
            },
        ],
    ),
    language!(
        "ruby",
        "Ruby",
        1,
        &["rb", "rake", "gemspec", "ru"],
        &["Gemfile", "Rakefile"],
        &[
            toolchain(
                "rubocop",
                "RuboCop",
                F_LINT,
                Needs::Ruby,
                &["gem install rubocop -v 1.93.0"],
                "gem uninstall rubocop",
            ),
            toolchain(
                "ruby-lsp",
                "ruby-lsp",
                LS,
                Needs::Ruby,
                &["gem install ruby-lsp -v 0.26.11"],
                "gem uninstall ruby-lsp",
            ),
        ],
    ),
    language!(
        "php",
        "PHP",
        1,
        &["php"],
        &[],
        &[
            Tool {
                id: "php-cs-fixer",
                name: "PHP CS Fixer",
                roles: F,
                install: Install::Download(Download::everywhere(PHP_CS_FIXER)),
                needs: Some(Needs::Php),
                binary: "php-cs-fixer",
            },
            npm(
                "intelephense",
                "Intelephense",
                LS,
                "intelephense",
                "node_modules/intelephense/lib/intelephense.js",
            ),
            Tool {
                id: "phpstan",
                name: "PHPStan",
                roles: LINT,
                install: Install::Download(Download::everywhere(PHPSTAN)),
                needs: Some(Needs::Php),
                binary: "phpstan",
            },
        ],
    ),
    language!(
        "shell",
        "Shell",
        1,
        &["sh", "bash", "bats", "ksh", "mksh"],
        &[],
        &[
            Tool {
                id: "shfmt",
                name: "shfmt",
                roles: F,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "shfmt",
                        "3.15.0",
                        "shfmt",
                        "shfmt",
                        "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt_v3.15.0_darwin_arm64",
                        "f47c095e05b61181986ae2043ff5025b6b7232ac194a75f519ab3f8e364653a9",
                        3_493_026,
                        Archive::Binary,
                    )),
                    mac_intel: Some(release(
                        "shfmt",
                        "3.15.0",
                        "shfmt",
                        "shfmt",
                        "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt_v3.15.0_darwin_amd64",
                        "443074cbeda9421d3733e33f2600f918f92a0e3386dfd012379a7c933f06e89d",
                        3_695_184,
                        Archive::Binary,
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "shfmt",
            },
            npm(
                "bash-language-server",
                "bash-language-server",
                LS,
                "bash-language-server",
                "node_modules/bash-language-server/out/cli.js",
            ),
            Tool {
                id: "shellcheck",
                name: "ShellCheck",
                roles: LINT,
                install: Install::Download(Download {
                    mac_arm: Some(release(
                        "ShellCheck",
                        "0.12.0",
                        "shellcheck",
                        "shellcheck",
                        "https://github.com/koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.darwin.aarch64.tar.gz",
                        "c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307",
                        9_515_534,
                        Archive::TarGz("shellcheck-v0.12.0/shellcheck"),
                    )),
                    mac_intel: Some(release(
                        "ShellCheck",
                        "0.12.0",
                        "shellcheck",
                        "shellcheck",
                        "https://github.com/koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.darwin.x86_64.tar.gz",
                        "5d7d970bb3b1f4bbc085bb832931732628969873df9e13678cd0204ab540fc65",
                        1_903_365,
                        Archive::TarGz("shellcheck-v0.12.0/shellcheck"),
                    )),
                    windows: None,
                    linux: None,
                }),
                needs: None,
                binary: "shellcheck",
            },
        ],
    ),
    language!(
        "dart",
        "Dart",
        2,
        &["dart"],
        &[],
        &[
            system("dart-format", "dart format", F, Needs::Dart, "dart"),
            system(
                "dart-analysis-server",
                "Dart analysis server",
                LS_LINT,
                Needs::Dart,
                "dart"
            ),
        ],
    ),
    language!(
        "lua",
        "Lua",
        2,
        &["lua"],
        &[],
        &[
            downloaded("stylua", "StyLua", F, STYLUA, "stylua"),
            downloaded(
                "lua-language-server",
                "lua-language-server",
                LS,
                LUA_LANGUAGE_SERVER,
                ""
            ),
        ],
    ),
    language!(
        "elixir",
        "Elixir",
        2,
        &["ex", "exs"],
        &[],
        &[
            system("mix-format", "mix format", F, Needs::Elixir, "mix"),
            Tool {
                needs: Some(Needs::Elixir),
                ..downloaded("expert", "Expert", LS, EXPERT, "expert")
            },
            // Credo is a dependency in the project's mix.exs; Mood Code runs it through the project's mix.
            system("credo", "Credo", LINT, Needs::Elixir, "mix"),
        ],
    ),
    language!(
        "zig",
        "Zig",
        2,
        &["zig"],
        &[],
        &[
            system("zig-fmt", "zig fmt", F, Needs::Zig, "zig"),
            Tool {
                needs: Some(Needs::Zig),
                ..downloaded("zls", "ZLS", LS, ZLS, "zls")
            },
        ],
    ),
    language!(
        "scala",
        "Scala",
        2,
        &["scala", "sc", "sbt"],
        &[],
        &[
            downloaded("scalafmt", "scalafmt", F, SCALAFMT, "scalafmt"),
            toolchain(
                "metals",
                "Metals",
                LS_LINT,
                Needs::Coursier,
                &["cs install metals:1.6.9"],
                "cs uninstall metals",
            ),
        ],
    ),
    language!(
        "haskell",
        "Haskell",
        2,
        &["hs", "lhs"],
        &[],
        &[
            downloaded("ormolu", "Ormolu", F, ORMOLU, "ormolu"),
            Tool {
                binary: "haskell-language-server-wrapper",
                ..toolchain(
                    "hls",
                    "haskell-language-server",
                    LS_LINT,
                    Needs::Ghcup,
                    &["ghcup install hls 2.15.0.0"],
                    "ghcup rm hls 2.15.0.0",
                )
            },
        ],
    ),
    language!(
        "sql",
        "SQL",
        2,
        &["sql"],
        &[],
        &[
            npm(
                "sql-formatter",
                "sql-formatter",
                F,
                "sql-formatter",
                "node_modules/sql-formatter/bin/sql-formatter-cli.cjs",
            ),
            downloaded("sqls", "sqls", LS, SQLS, "sqls"),
        ],
    ),
    language!(
        "html-css",
        "HTML/CSS",
        2,
        &["html", "htm", "css", "scss", "less"],
        &[],
        &[
            PRETTIER,
            npm(
                "vscode-langservers",
                "vscode-langservers-extracted",
                LS,
                "vscode-langservers-extracted",
                "node_modules/vscode-langservers-extracted/bin/vscode-html-language-server",
            ),
        ],
    ),
    language!(
        "json",
        "JSON",
        2,
        &["json", "jsonc"],
        &[],
        &[
            PRETTIER,
            npm(
                "vscode-json-language-server",
                "vscode-json-language-server",
                LS,
                "vscode-langservers-extracted",
                "node_modules/vscode-langservers-extracted/bin/vscode-json-language-server",
            ),
        ],
    ),
    language!(
        "yaml",
        "YAML",
        2,
        &["yml", "yaml"],
        &[],
        &[
            PRETTIER,
            npm(
                "yaml-language-server",
                "yaml-language-server",
                LS,
                "yaml-language-server",
                "node_modules/yaml-language-server/bin/yaml-language-server",
            ),
        ],
    ),
    language!(
        "toml",
        "TOML",
        2,
        &["toml"],
        &[],
        &[downloaded("taplo", "Taplo", F_LS, TAPLO, "taplo")],
    ),
    language!(
        "markdown",
        "Markdown",
        2,
        &["md", "markdown"],
        &[],
        &[
            PRETTIER,
            downloaded("marksman", "marksman", LS, MARKSMAN, "marksman")
        ],
    ),
    language!(
        "terraform",
        "Terraform",
        2,
        &["tf", "tfvars"],
        &[],
        &[
            system(
                "terraform-fmt",
                "terraform fmt",
                F,
                Needs::Terraform,
                "terraform"
            ),
            downloaded(
                "terraform-ls",
                "terraform-ls",
                LS,
                TERRAFORM_LS,
                "terraform-ls"
            ),
            downloaded("tflint", "tflint", LINT, TFLINT, "tflint"),
        ],
    ),
    language!(
        "dockerfile",
        "Dockerfile",
        2,
        &["dockerfile"],
        &["Dockerfile", "Containerfile"],
        &[
            npm(
                "dockerfile-language-server",
                "dockerfile-language-server",
                LS,
                "dockerfile-language-server-nodejs",
                "node_modules/dockerfile-language-server-nodejs/bin/docker-langserver",
            ),
            downloaded("hadolint", "hadolint", LINT, HADOLINT, "hadolint"),
        ],
    ),
    icon_theme!(
        "catppuccin-icons",
        "Catppuccin Icons",
        1,
        &[Tool {
            id: "icons",
            name: "Catppuccin Icons",
            roles: ICONS,
            install: Install::Download(Download::everywhere(CATPPUCCIN)),
            needs: None,
            binary: "",
        }],
    ),
    icon_theme!(
        "symbols",
        "Symbols",
        1,
        &[Tool {
            id: "icons",
            name: "Symbols",
            roles: ICONS,
            install: Install::Download(Download::everywhere(SYMBOLS)),
            needs: None,
            binary: "",
        }],
    ),
    icon_theme!(
        "vscode-icons",
        "vscode-icons",
        1,
        &[Tool {
            id: "icons",
            name: "vscode-icons",
            roles: ICONS,
            install: Install::Download(Download::everywhere(VSCODE_ICONS)),
            needs: None,
            binary: "",
        }],
    ),
    icon_theme!(
        "seti",
        "Seti",
        1,
        &[Tool {
            id: "icons",
            name: "Seti",
            roles: ICONS,
            install: Install::Download(Download::everywhere(SETI)),
            needs: None,
            binary: "",
        }],
    ),
];

const JDTLS: Release = release(
    "Eclipse JDT LS",
    "1.64.0",
    "jdtls",
    "config_mac/config.ini",
    "https://download.eclipse.org/jdtls/milestones/1.64.0/jdt-language-server-1.64.0-202612071418.tar.gz",
    "3621cbc4649c676873676bfde8bcf07bf3ed08da19e04bd98ab8aff5debdf6fd",
    50_600_952,
    Archive::TarGzTree(""),
);

const SWIFTLINT: Release = release(
    "SwiftLint",
    "0.65.1",
    "swiftlint",
    "swiftlint",
    "https://github.com/realm/SwiftLint/releases/download/0.65.1/portable_swiftlint.zip",
    "c1e429b0599cf1b516f369a2d9ec04eaf0e436f3c12b637df8851fa52ff694d0",
    11_952_647,
    Archive::Zip("swiftlint"),
);

const PHP_CS_FIXER: Release = release(
    "PHP CS Fixer",
    "3.95.33",
    "php-cs-fixer",
    "php-cs-fixer",
    "https://github.com/PHP-CS-Fixer/PHP-CS-Fixer/releases/download/v3.95.33/php-cs-fixer.phar",
    "b5250585d52f38ab769a53af0be737ae8723aaf67e2f195ebdbae8a086e7a5f0",
    3_754_538,
    Archive::Binary,
);

const PHPSTAN: Release = release(
    "PHPStan",
    "2.4.0",
    "phpstan",
    "phpstan",
    "https://github.com/phpstan/phpstan/releases/download/2.4.0/phpstan.phar",
    "1c11abdb3f030d51decea6c533be6d1f7145c672a06bb1213e466857c2a57b76",
    32_268_652,
    Archive::Binary,
);

const CATPPUCCIN: Release = release(
    "Catppuccin Icons",
    "1.26.0",
    "icons",
    "dist/mocha/theme.json",
    "https://github.com/catppuccin/vscode-icons/releases/download/v1.26.0/catppuccin-vsc-icons-1.26.0.vsix",
    "57566136d0a8ba8d040eb6e5be866c88ccbb04f3d219d3a7e52a19978900ff3d",
    1_946_592,
    Archive::ZipTree("extension/"),
);

const SYMBOLS: Release = release(
    "Symbols",
    "0.0.26",
    "icons",
    "src/symbol-icon-theme.modified.json",
    "https://github.com/miguelsolorio/vscode-symbols/releases/download/0.0.26/symbols-0.0.26.vsix",
    "4607d914804c262ed8a722f3d024befe33174f777ed64fb2dbaf4f8bfaec49a3",
    1_646_445,
    Archive::ZipTree("extension/"),
);

const VSCODE_ICONS: Release = release(
    "vscode-icons",
    "13.0.0",
    "icons",
    "dist/src/vsicons-icon-theme.json",
    "https://github.com/vscode-icons/vscode-icons/releases/download/v13.0.0/vscode-icons-13.0.0.vsix",
    "0f38ea41a7a9395d79d2ca712b5930009416fa609b9a77f9eb90247125258983",
    2_506_003,
    Archive::ZipTree("extension/"),
);

// The theme's author publishes it to npm with the font's source SVG and its mapping; icons.rs turns the glyphs into
// coloured SVG files on first load.
const SETI: Release = release(
    "Seti",
    "1.11.0",
    "icons",
    "styles/components/icons/mapping.less",
    "https://registry.npmjs.org/seti-ui/-/seti-ui-1.11.0.tgz",
    "36c62e3845337a61df23c2e577b624c461f6150df21a5fce69c9687480174fa1",
    2_937_347,
    Archive::NpmPackage,
);

const STYLUA: Download = Download {
    mac_arm: Some(release(
        "StyLua",
        "2.6.0",
        "stylua",
        "stylua",
        "https://github.com/JohnnyMorganz/StyLua/releases/download/v2.6.0/stylua-macos-aarch64.zip",
        "dab9b66d340ca5ffc8225211f1dcf89b84783e09b8cbec8c518497eba81f3c42",
        3_038_001,
        Archive::Zip("stylua"),
    )),
    mac_intel: Some(release(
        "StyLua",
        "2.6.0",
        "stylua",
        "stylua",
        "https://github.com/JohnnyMorganz/StyLua/releases/download/v2.6.0/stylua-macos-x86_64.zip",
        "90779aa873837b2dff8eb3361bd27950303914c24265a59cae0a0d0629d71585",
        3_139_236,
        Archive::Zip("stylua"),
    )),
    windows: Some(release(
        "StyLua",
        "2.6.0",
        "stylua",
        "stylua.exe",
        "https://github.com/JohnnyMorganz/StyLua/releases/download/v2.6.0/stylua-windows-x86_64.zip",
        "fd13b4014e3b779c244bbc03f2c282e357f15bc526de6a6fa5ecbc447538313c",
        2_946_498,
        Archive::Zip("stylua.exe"),
    )),
    linux: Some(release(
        "StyLua",
        "2.6.0",
        "stylua",
        "stylua",
        "https://github.com/JohnnyMorganz/StyLua/releases/download/v2.6.0/stylua-linux-x86_64.zip",
        "a485f72bbfa22e4642e77a84b5edc2611a5cab7477b34e2e709dd8f78e919895",
        3_329_702,
        Archive::Zip("stylua"),
    )),
};

const LUA_LANGUAGE_SERVER: Download = Download {
    mac_arm: Some(release(
        "lua-language-server",
        "3.19.2",
        "lua-language-server",
        "bin/lua-language-server",
        "https://github.com/LuaLS/lua-language-server/releases/download/3.19.2/lua-language-server-3.19.2-darwin-arm64.tar.gz",
        "79149584320a23bd5fcd5bc31f47a1975acd8a4560a0e89036bb1016fa61687f",
        3_286_148,
        Archive::TarGzTree(""),
    )),
    mac_intel: Some(release(
        "lua-language-server",
        "3.19.2",
        "lua-language-server",
        "bin/lua-language-server",
        "https://github.com/LuaLS/lua-language-server/releases/download/3.19.2/lua-language-server-3.19.2-darwin-x64.tar.gz",
        "6f2174ece5ec63bcd9d5b22b2c902445c1cd9045fafe48c62602448ebf4c09cc",
        2_337_043,
        Archive::TarGzTree(""),
    )),
    windows: Some(release(
        "lua-language-server",
        "3.19.2",
        "lua-language-server",
        "bin/lua-language-server.exe",
        "https://github.com/LuaLS/lua-language-server/releases/download/3.19.2/lua-language-server-3.19.2-win32-x64.zip",
        "4a3dc851b3b31e7b75a23f645d1ba4a2137579a55f5fa4edbb17a3e2a6254044",
        4_455_290,
        Archive::ZipTree(""),
    )),
    linux: Some(release(
        "lua-language-server",
        "3.19.2",
        "lua-language-server",
        "bin/lua-language-server",
        "https://github.com/LuaLS/lua-language-server/releases/download/3.19.2/lua-language-server-3.19.2-linux-x64.tar.gz",
        "93ad326b10f6c00911dd8c450fa098332dbd8f9f45d1052f5636a2d54479b947",
        3_696_210,
        Archive::TarGzTree(""),
    )),
};

const EXPERT: Download = Download {
    mac_arm: Some(release(
        "Expert",
        "0.2.6",
        "expert",
        "expert",
        "https://github.com/expert-lsp/expert/releases/download/v0.2.6/expert_darwin_arm64",
        "df24bea6db68faee57b049bf881300a9481470b5f00134c28382a2cef4707edd",
        42_055_000,
        Archive::Binary,
    )),
    mac_intel: Some(release(
        "Expert",
        "0.2.6",
        "expert",
        "expert",
        "https://github.com/expert-lsp/expert/releases/download/v0.2.6/expert_darwin_amd64",
        "9286116b7a5832f0610c1c13f9dfbc8d9768e209a4c28238c09c8ebbe4275ac0",
        44_048_437,
        Archive::Binary,
    )),
    windows: Some(release(
        "Expert",
        "0.2.6",
        "expert",
        "expert.exe",
        "https://github.com/expert-lsp/expert/releases/download/v0.2.6/expert_windows_amd64.exe",
        "f5f47a4df091d94eb4e45dfa72b8574de624a1a00882651731252c174f799c87",
        58_803_200,
        Archive::Binary,
    )),
    linux: Some(release(
        "Expert",
        "0.2.6",
        "expert",
        "expert",
        "https://github.com/expert-lsp/expert/releases/download/v0.2.6/expert_linux_amd64",
        "e06c0c4b482582150475413cc2bd0a1bb3f2f1ec7b9a19cdda560d7b35f5e559",
        50_826_200,
        Archive::Binary,
    )),
};

const ZLS: Download = Download {
    mac_arm: Some(release(
        "ZLS",
        "0.17.0",
        "zls",
        "zls",
        "https://github.com/zigtools/zls/releases/download/0.17.0/zls-aarch64-macos.tar.xz",
        "2e451358b4f7e2d4b1fccb65db177dbb321c5a98e95f67e09aa72d6ecfb39d20",
        1_045_676,
        Archive::TarXz("zls"),
    )),
    mac_intel: Some(release(
        "ZLS",
        "0.17.0",
        "zls",
        "zls",
        "https://github.com/zigtools/zls/releases/download/0.17.0/zls-x86_64-macos.tar.xz",
        "0801481ebf0027620db6729968c069401c7b80f376d35f9f91f480d72c393523",
        1_214_848,
        Archive::TarXz("zls"),
    )),
    windows: Some(release(
        "ZLS",
        "0.17.0",
        "zls",
        "zls.exe",
        "https://github.com/zigtools/zls/releases/download/0.17.0/zls-x86_64-windows.zip",
        "b0e557b13032322f530a818ea4eb899a51a2e738808397a8cf3868fd56b73972",
        4_872_862,
        Archive::Zip("zls.exe"),
    )),
    linux: Some(release(
        "ZLS",
        "0.17.0",
        "zls",
        "zls",
        "https://github.com/zigtools/zls/releases/download/0.17.0/zls-x86_64-linux.tar.xz",
        "dfa4514e1868803fdf2ae56832c88b9d400094d70ea6bb136b57bcc91af10258",
        4_070_752,
        Archive::TarXz("zls"),
    )),
};

const SCALAFMT: Download = Download {
    mac_arm: Some(release(
        "scalafmt",
        "3.11.5",
        "scalafmt",
        "scalafmt",
        "https://github.com/scalameta/scalafmt/releases/download/v3.11.5/scalafmt-aarch64-apple-darwin.zip",
        "8ccd72f826dd33b5c7ab5e0e01944044d041aa8c3c49cbda3caac31930483d5d",
        16_360_968,
        Archive::Zip("scalafmt"),
    )),
    mac_intel: Some(release(
        "scalafmt",
        "3.11.5",
        "scalafmt",
        "scalafmt",
        "https://github.com/scalameta/scalafmt/releases/download/v3.11.5/scalafmt-x86_64-apple-darwin.zip",
        "33d012e18f322ac9855496bb0f6c6528f5d880d8ba225e5031ec24fff6963394",
        17_658_507,
        Archive::Zip("scalafmt"),
    )),
    windows: Some(release(
        "scalafmt",
        "3.11.5",
        "scalafmt",
        "scalafmt.exe",
        "https://github.com/scalameta/scalafmt/releases/download/v3.11.5/scalafmt-x86_64-pc-win32.zip",
        "d420e6a7205cd87520dc09160e3c420dac7a9782150054b1c42cf2e6c98030db",
        11_370_500,
        Archive::Zip("scalafmt.exe"),
    )),
    linux: Some(release(
        "scalafmt",
        "3.11.5",
        "scalafmt",
        "scalafmt",
        "https://github.com/scalameta/scalafmt/releases/download/v3.11.5/scalafmt-x86_64-pc-linux.zip",
        "7b0e44cc193eeff06daa14b394dc0489d8eaa4537eb945522f7f267641ed8c2b",
        15_496_517,
        Archive::Zip("scalafmt"),
    )),
};

const ORMOLU: Download = Download {
    mac_arm: Some(release(
        "Ormolu",
        "0.9.0.0",
        "ormolu",
        "ormolu",
        "https://github.com/tweag/ormolu/releases/download/0.9.0.0/ormolu-aarch64-darwin.zip",
        "39efe03a0f41385bd5a1a7f874acf195fb5f6d09673be96a24f708508bb86a20",
        23_481_402,
        Archive::ZipTree(""),
    )),
    mac_intel: Some(release(
        "Ormolu",
        "0.9.0.0",
        "ormolu",
        "ormolu",
        "https://github.com/tweag/ormolu/releases/download/0.9.0.0/ormolu-x86_64-darwin.zip",
        "6d098117122b10d26c0a2976beeb729b322a23825789b7f1817541dc6041ab19",
        7_823_089,
        Archive::ZipTree(""),
    )),
    windows: Some(release(
        "Ormolu",
        "0.9.0.0",
        "ormolu",
        "ormolu.exe",
        "https://github.com/tweag/ormolu/releases/download/0.9.0.0/ormolu-x86_64-windows.zip",
        "afcde0c0a9bace9c8ae9bd98d027620b2901947670dfc54f63fa44c221d5b19d",
        18_555_622,
        Archive::Zip("ormolu.exe"),
    )),
    linux: Some(release(
        "Ormolu",
        "0.9.0.0",
        "ormolu",
        "ormolu",
        "https://github.com/tweag/ormolu/releases/download/0.9.0.0/ormolu-x86_64-linux.zip",
        "367eb4969986504cf171f71f91e24ea5d7d9d97c41701e8e6eef9b642fd0d201",
        8_744_258,
        Archive::Zip("ormolu"),
    )),
};

// sqls publishes one Intel macOS build; Apple silicon runs it under Rosetta 2.
const SQLS: Download = Download {
    mac_arm: Some(release(
        "sqls",
        "0.2.48",
        "sqls",
        "sqls",
        "https://github.com/sqls-server/sqls/releases/download/v0.2.48/sqls-darwin-0.2.48.zip",
        "b44165ca597a4b4298d56657bc911aa3ca8a591befefde4e29566923c6229f3d",
        10_731_807,
        Archive::Zip("sqls"),
    )),
    mac_intel: Some(release(
        "sqls",
        "0.2.48",
        "sqls",
        "sqls",
        "https://github.com/sqls-server/sqls/releases/download/v0.2.48/sqls-darwin-0.2.48.zip",
        "b44165ca597a4b4298d56657bc911aa3ca8a591befefde4e29566923c6229f3d",
        10_731_807,
        Archive::Zip("sqls"),
    )),
    windows: Some(release(
        "sqls",
        "0.2.48",
        "sqls",
        "sqls.exe",
        "https://github.com/sqls-server/sqls/releases/download/v0.2.48/sqls-windows-0.2.48.zip",
        "df6453b2ddcb4e748547d0288b826251a24af099749dc7a9ddea587aac3d4365",
        10_743_962,
        Archive::Zip("sqls.exe"),
    )),
    linux: Some(release(
        "sqls",
        "0.2.48",
        "sqls",
        "sqls",
        "https://github.com/sqls-server/sqls/releases/download/v0.2.48/sqls-linux-0.2.48.zip",
        "30047b92c41658c821b7803d2c2a3a1ce4e17ee769ceff6f24bb9e3daaf5d4dc",
        10_736_904,
        Archive::Zip("sqls"),
    )),
};

// Taplo publishes no checksums; these are the sha256 of its official 0.10.0 assets, taken on 2026-12-11. Its PyPI
// wheels are checksummed but built without the language server.
const TAPLO: Download = Download {
    mac_arm: Some(release(
        "Taplo",
        "0.10.0",
        "taplo",
        "taplo",
        "https://github.com/tamasfe/taplo/releases/download/0.10.0/taplo-darwin-aarch64.gz",
        "713734314c3e71894b9e77513c5349835eefbd52908445a0d73b0c7dc469347d",
        4_616_415,
        Archive::Gz,
    )),
    mac_intel: Some(release(
        "Taplo",
        "0.10.0",
        "taplo",
        "taplo",
        "https://github.com/tamasfe/taplo/releases/download/0.10.0/taplo-darwin-x86_64.gz",
        "898122cde3a0b1cd1cbc2d52d3624f23338218c91b5ddb71518236a4c2c10ef2",
        4_921_954,
        Archive::Gz,
    )),
    windows: Some(release(
        "Taplo",
        "0.10.0",
        "taplo",
        "taplo.exe",
        "https://github.com/tamasfe/taplo/releases/download/0.10.0/taplo-windows-x86_64.zip",
        "1615eed140039bd58e7089109883b1c434de5d6de8f64a993e6e8c80ca57bdf9",
        5_182_591,
        Archive::Zip("taplo.exe"),
    )),
    linux: Some(release(
        "Taplo",
        "0.10.0",
        "taplo",
        "taplo",
        "https://github.com/tamasfe/taplo/releases/download/0.10.0/taplo-linux-x86_64.gz",
        "8fe196b894ccf9072f98d4e1013a180306e17d244830b03986ee5e8eabeb6156",
        5_116_068,
        Archive::Gz,
    )),
};

const MARKSMAN: Download = Download {
    mac_arm: Some(release(
        "marksman",
        "2026-02-08",
        "marksman",
        "marksman",
        "https://github.com/artempyanykh/marksman/releases/download/2026-02-08/marksman-macos",
        "6a801c17b5ac0dba69787c5282b3b3bd416e66c96253fae098d311c6bbd1833b",
        43_856_208,
        Archive::Binary,
    )),
    mac_intel: Some(release(
        "marksman",
        "2026-02-08",
        "marksman",
        "marksman",
        "https://github.com/artempyanykh/marksman/releases/download/2026-02-08/marksman-macos",
        "6a801c17b5ac0dba69787c5282b3b3bd416e66c96253fae098d311c6bbd1833b",
        43_856_208,
        Archive::Binary,
    )),
    windows: Some(release(
        "marksman",
        "2026-02-08",
        "marksman",
        "marksman.exe",
        "https://github.com/artempyanykh/marksman/releases/download/2026-02-08/marksman.exe",
        "a6d05beb08ebe41b0a9f09c98a438540421436fa5531424c22e0bb1d22529705",
        20_502_938,
        Archive::Binary,
    )),
    linux: Some(release(
        "marksman",
        "2026-02-08",
        "marksman",
        "marksman",
        "https://github.com/artempyanykh/marksman/releases/download/2026-02-08/marksman-linux-x64",
        "be5098e8213219269c47fc0d916a66fa31ce0602ec967475c722260aabf26087",
        22_500_875,
        Archive::Binary,
    )),
};

const TERRAFORM_LS: Download = Download {
    mac_arm: Some(release(
        "terraform-ls",
        "0.39.1",
        "terraform-ls",
        "terraform-ls",
        "https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_darwin_arm64.zip",
        "07748aa989fc3b9f6e4538ff83bc2e607ebc20c7587ce6556ae555d631e70b1b",
        34_111_708,
        Archive::Zip("terraform-ls"),
    )),
    mac_intel: Some(release(
        "terraform-ls",
        "0.39.1",
        "terraform-ls",
        "terraform-ls",
        "https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_darwin_amd64.zip",
        "25814afdbec9163de4ad8db58960195b9fc65ddc5405a5df7163bbdbd08b5325",
        34_858_367,
        Archive::Zip("terraform-ls"),
    )),
    windows: Some(release(
        "terraform-ls",
        "0.39.1",
        "terraform-ls",
        "terraform-ls.exe",
        "https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_windows_amd64.zip",
        "bb8523b2e109c2ad719dbf6245c4be035386e322cb44e8f01c74b1caa4680efb",
        34_579_670,
        Archive::Zip("terraform-ls.exe"),
    )),
    linux: Some(release(
        "terraform-ls",
        "0.39.1",
        "terraform-ls",
        "terraform-ls",
        "https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_linux_amd64.zip",
        "fe2a158e4a1a8ec8047dae9e06c439b468412aa579929ba28b2e1258cedef9c0",
        34_430_497,
        Archive::Zip("terraform-ls"),
    )),
};

const TFLINT: Download = Download {
    mac_arm: Some(release(
        "tflint",
        "0.66.0",
        "tflint",
        "tflint",
        "https://github.com/terraform-linters/tflint/releases/download/v0.66.0/tflint_darwin_arm64.zip",
        "859b26af07ead7e65cee7eec9d050b2e2571dc28395b7a39191cae088cd67803",
        17_084_097,
        Archive::Zip("tflint"),
    )),
    mac_intel: Some(release(
        "tflint",
        "0.66.0",
        "tflint",
        "tflint",
        "https://github.com/terraform-linters/tflint/releases/download/v0.66.0/tflint_darwin_amd64.zip",
        "e2d98b60adb2602a252ee9efb036e237edf13c8fda91f4d513d3357e1a01a889",
        18_395_825,
        Archive::Zip("tflint"),
    )),
    windows: Some(release(
        "tflint",
        "0.66.0",
        "tflint",
        "tflint.exe",
        "https://github.com/terraform-linters/tflint/releases/download/v0.66.0/tflint_windows_amd64.zip",
        "e3acd1d89c735ce6e09108c9277f26076ebeb385c1f77a73c1cbf1826ed626a7",
        18_384_871,
        Archive::Zip("tflint.exe"),
    )),
    linux: Some(release(
        "tflint",
        "0.66.0",
        "tflint",
        "tflint",
        "https://github.com/terraform-linters/tflint/releases/download/v0.66.0/tflint_linux_amd64.zip",
        "22be11cadc25cd02401e94c0ccc91aa63467debb8485c2a755d98f4c0a9d1e2e",
        17_918_510,
        Archive::Zip("tflint"),
    )),
};

const HADOLINT: Download = Download {
    mac_arm: Some(release(
        "hadolint",
        "2.16.1",
        "hadolint",
        "hadolint",
        "https://github.com/hadolint/hadolint/releases/download/v2.16.1/hadolint-macos-arm64",
        "9c04539bd0eb6306b07bb42431013ddc2099f3d3e2363449df11709008d61712",
        105_025_288,
        Archive::Binary,
    )),
    mac_intel: Some(release(
        "hadolint",
        "2.16.1",
        "hadolint",
        "hadolint",
        "https://github.com/hadolint/hadolint/releases/download/v2.16.1/hadolint-macos-x86_64",
        "a92fe0bfefe1d4aa5082c54ad051f1e9c8b5b21f0a9cfa475867ee1cd5882672",
        23_960_336,
        Archive::Binary,
    )),
    windows: Some(release(
        "hadolint",
        "2.16.1",
        "hadolint",
        "hadolint.exe",
        "https://github.com/hadolint/hadolint/releases/download/v2.16.1/hadolint-windows-x86_64.exe",
        "5a6143afe4def7cab2d0f7deb1038171ee16095c2a020df648fdb75d541301da",
        87_470_592,
        Archive::Binary,
    )),
    linux: Some(release(
        "hadolint",
        "2.16.1",
        "hadolint",
        "hadolint",
        "https://github.com/hadolint/hadolint/releases/download/v2.16.1/hadolint-linux-x86_64",
        "a61d39d96e6567f80066a978f37374116392ebae7024f1e09130eb1c96402244",
        56_665_608,
        Archive::Binary,
    )),
};

// rustup components take no version, so they have none.
pub fn pinned_version(commands: &[&'static str]) -> Option<&'static str> {
    commands.iter().find_map(|command| {
        let all: Vec<&'static str> = command.split_whitespace().collect();
        match all.as_slice() {
            ["cs", "install", app, ..] => return app.split_once(':').map(|(_, version)| version),
            ["ghcup", "install", _, version, ..] => return Some(version),
            _ => {}
        }
        let mut words = all.into_iter();
        while let Some(word) = words.next() {
            if let Some((_, version)) = word.split_once("@v") {
                return Some(version);
            }
            if word == "--version" || word == "-v" {
                return words.next();
            }
        }
        None
    })
}

pub fn plugin(id: &str) -> Option<&'static Plugin> {
    CATALOG.iter().find(|plugin| plugin.id == id)
}

pub fn for_file(name: &str) -> Option<&'static Plugin> {
    let extension = std::path::Path::new(name)
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase());
    CATALOG.iter().find(|plugin| {
        plugin.category == Category::Language
            && (plugin.file_names.contains(&name)
                || extension
                    .as_deref()
                    .is_some_and(|ext| plugin.extensions.contains(&ext)))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn there_are_twelve_wave_one_and_fourteen_wave_two_languages() {
        let count = |wave| {
            CATALOG
                .iter()
                .filter(|plugin| plugin.category == Category::Language && plugin.wave == wave)
                .count()
        };
        assert_eq!(count(1), 12);
        assert_eq!(count(2), 14);
        let languages = CATALOG
            .iter()
            .filter(|plugin| plugin.category == Category::Language);
        let (planned, installable): (Vec<_>, Vec<_>) =
            languages.partition(|plugin| plugin.is_planned());
        assert_eq!(installable.len(), 26);
        assert!(planned.is_empty());
        let themes: Vec<_> = CATALOG
            .iter()
            .filter(|plugin| plugin.category == Category::IconTheme)
            .map(|plugin| plugin.id)
            .collect();
        assert_eq!(
            themes,
            ["catppuccin-icons", "symbols", "vscode-icons", "seti"]
        );
    }

    #[test]
    fn ids_are_unique_and_every_plugin_can_be_installed() {
        let mut ids: Vec<_> = CATALOG.iter().map(|plugin| plugin.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
        for plugin in CATALOG {
            assert!(!plugin.tools.is_empty(), "{}", plugin.id);
            for tool in plugin.tools {
                assert!(!matches!(tool.install, Install::Planned), "{}", tool.id);
            }
            let mut tools: Vec<_> = plugin.tools.iter().map(|tool| tool.id).collect();
            tools.sort_unstable();
            tools.dedup();
            assert_eq!(tools.len(), plugin.tools.len(), "{}", plugin.id);
        }
    }

    #[test]
    fn wave_one_languages_have_a_formatter_and_a_language_server() {
        for plugin in CATALOG
            .iter()
            .filter(|plugin| plugin.category == Category::Language && plugin.wave == 1)
        {
            for role in [Role::Formatter, Role::LanguageServer, Role::Linter] {
                assert!(
                    plugin.tools.iter().any(|tool| tool.roles.contains(&role)),
                    "{} has no {role:?}",
                    plugin.id
                );
            }
        }
    }

    #[test]
    fn wave_two_languages_have_a_language_server_and_all_but_dockerfile_a_formatter() {
        for plugin in CATALOG
            .iter()
            .filter(|plugin| plugin.category == Category::Language && plugin.wave == 2)
        {
            let has = |role| plugin.tools.iter().any(|tool| tool.roles.contains(&role));
            assert!(has(Role::LanguageServer), "{}", plugin.id);
            assert_eq!(
                has(Role::Formatter),
                plugin.id != "dockerfile",
                "{}",
                plugin.id
            );
        }
    }

    #[test]
    fn installable_wave_two_languages_have_prettier_and_a_language_server() {
        for id in ["html-css", "json", "yaml"] {
            let plugin = plugin(id).unwrap();
            assert!(matches!(
                plugin.tool("prettier").unwrap().install,
                Install::Bundled
            ));
            let servers: Vec<_> = plugin
                .tools
                .iter()
                .filter(|tool| tool.roles.contains(&Role::LanguageServer))
                .collect();
            assert_eq!(servers.len(), 1, "{id}");
            let Install::Npm { lock, entry } = servers[0].install else {
                panic!("{id} has no npm language server");
            };
            let lock = super::super::npm::lock(lock).unwrap();
            let package = entry.split('/').nth(1).unwrap();
            assert_eq!(package, lock.package, "{id}");
        }
    }

    // Mood Code ships for Apple silicon and Intel Macs, Windows x64 and Linux x64.
    #[test]
    fn every_wave_two_download_has_a_build_for_every_shipped_platform() {
        for plugin in CATALOG.iter().filter(|plugin| plugin.wave == 2) {
            for tool in plugin.tools {
                let Install::Download(download) = &tool.install else {
                    continue;
                };
                let builds = [
                    ("Apple silicon", &download.mac_arm, false),
                    ("Intel Mac", &download.mac_intel, false),
                    ("Windows", &download.windows, true),
                    ("Linux", &download.linux, false),
                ];
                for (platform, release, is_windows) in builds {
                    let release = release
                        .as_ref()
                        .unwrap_or_else(|| panic!("{} has no {platform} build", tool.id));
                    assert_eq!(
                        release.binary.ends_with(".exe"),
                        is_windows,
                        "{} on {platform}",
                        tool.id
                    );
                }
                let dirs: Vec<_> = download.releases().map(|release| release.dir).collect();
                assert!(dirs.iter().all(|dir| *dir == dirs[0]), "{}", tool.id);
            }
        }
    }

    #[test]
    fn every_pinned_download_has_a_sha256_size_and_official_source() {
        for plugin in CATALOG {
            for tool in plugin.tools {
                let Install::Download(download) = &tool.install else {
                    continue;
                };
                for release in download.releases() {
                    assert_eq!(release.sha256.len(), 64, "{}", release.name);
                    assert!(release.sha256.chars().all(|c| c.is_ascii_hexdigit()));
                    assert!(release.size > 0, "{}", release.name);
                    assert!(
                        super::super::download::is_official(release.url),
                        "{}",
                        release.url
                    );
                    assert!(
                        release.url.contains(release.version)
                            || release.url.contains(&release.version.replace('.', "")),
                        "{} does not name {}",
                        release.url,
                        release.version
                    );
                }
            }
        }
    }

    #[test]
    fn toolchain_commands_pin_a_version_where_the_installer_takes_one() {
        for plugin in CATALOG {
            for tool in plugin.tools {
                if let Install::Toolchain { commands, .. } = tool.install {
                    for command in commands {
                        let pinned = pinned_version(&[command]).is_some()
                            || command.starts_with("rustup component add");
                        assert!(pinned, "{command}");
                    }
                }
            }
        }
    }

    #[test]
    fn toolchain_versions_are_read_from_their_commands() {
        let pinned = |plugin: &str, tool: &str| {
            let Install::Toolchain { commands, .. } = plugin_tool(plugin, tool).install else {
                panic!("{tool} is not a toolchain tool");
            };
            pinned_version(commands)
        };
        assert_eq!(pinned("go", "gopls"), Some("0.24.0"));
        assert_eq!(pinned("csharp", "csharpier"), Some("1.4.2"));
        assert_eq!(pinned("ruby", "rubocop"), Some("1.93.0"));
        assert_eq!(pinned("rust", "rustfmt"), None);
        assert_eq!(pinned("scala", "metals"), Some("1.6.9"));
        assert_eq!(pinned("haskell", "hls"), Some("2.15.0.0"));
    }

    fn plugin_tool(plugin: &str, tool: &str) -> &'static Tool {
        super::plugin(plugin)
            .and_then(|found| found.tool(tool))
            .unwrap()
    }

    #[test]
    fn no_two_languages_claim_one_file_type() {
        let mut claims: Vec<String> = Vec::new();
        for plugin in CATALOG
            .iter()
            .filter(|plugin| plugin.category == Category::Language)
        {
            claims.extend(plugin.extensions.iter().map(|ext| format!(".{ext}")));
            claims.extend(plugin.file_names.iter().map(|name| (*name).to_owned()));
            for ext in plugin.extensions {
                assert_eq!(*ext, ext.to_lowercase(), "{}", plugin.id);
            }
        }
        let total = claims.len();
        claims.sort_unstable();
        claims.dedup();
        assert_eq!(claims.len(), total);
    }

    #[derive(serde::Deserialize)]
    struct ToolLicense {
        plugin: String,
        tool: String,
        version: String,
        license: String,
        url: String,
    }

    // The website's licenses page lists these; each must name the version the catalog installs.
    #[test]
    fn every_wave_two_tool_mood_code_installs_has_its_license_listed() {
        let listed: Vec<ToolLicense> =
            serde_json::from_str(include_str!("tool-licenses.json")).unwrap();
        for entry in &listed {
            assert!(!entry.license.is_empty() && entry.url.starts_with("https://"));
            assert!(
                plugin(&entry.plugin)
                    .and_then(|found| found.tool(&entry.tool))
                    .is_some(),
                "{} is not in the catalog",
                entry.tool
            );
        }
        for plugin in CATALOG.iter().filter(|plugin| plugin.wave == 2) {
            for tool in plugin.tools {
                let version = match &tool.install {
                    Install::Download(download) => download.releases().next().map(|r| r.version),
                    Install::Npm { lock, .. } => {
                        super::super::npm::lock(lock).map(|lock| lock.version.as_str())
                    }
                    Install::Toolchain { commands, .. } => pinned_version(commands),
                    Install::Bundled | Install::System | Install::Planned => continue,
                };
                let entry = listed
                    .iter()
                    .find(|entry| entry.plugin == plugin.id && entry.tool == tool.id);
                let entry = entry.unwrap_or_else(|| panic!("{} has no license entry", tool.id));
                assert_eq!(Some(entry.version.as_str()), version, "{}", tool.id);
            }
        }
    }

    #[test]
    fn sdk_tools_are_found_never_installed() {
        for (plugin, tool, needs) in [
            ("dart", "dart-format", Needs::Dart),
            ("dart", "dart-analysis-server", Needs::Dart),
            ("elixir", "mix-format", Needs::Elixir),
            ("elixir", "credo", Needs::Elixir),
            ("zig", "zig-fmt", Needs::Zig),
            ("terraform", "terraform-fmt", Needs::Terraform),
        ] {
            let found = plugin_tool(plugin, tool);
            assert!(matches!(found.install, Install::System), "{tool}");
            assert_eq!(found.needs, Some(needs), "{tool}");
            assert!(!found.binary.is_empty(), "{tool}");
        }
        for (plugin, tool, needs) in [
            ("scala", "metals", Needs::Coursier),
            ("haskell", "hls", Needs::Ghcup),
        ] {
            let found = plugin_tool(plugin, tool);
            assert!(matches!(found.install, Install::Toolchain { .. }), "{tool}");
            assert_eq!(found.needs, Some(needs), "{tool}");
        }
    }

    #[test]
    fn files_map_to_their_language() {
        let cases = [
            ("main.go", Some("go")),
            ("App.TSX", Some("typescript")),
            ("lib.rs", Some("rust")),
            ("x.hpp", Some("cpp")),
            ("Gemfile", Some("ruby")),
            ("Dockerfile", Some("dockerfile")),
            ("index.html", Some("html-css")),
            ("theme.SCSS", Some("html-css")),
            ("tsconfig.json", Some("json")),
            ("settings.jsonc", Some("json")),
            ("ci.yml", Some("yaml")),
            ("pnpm-workspace.yaml", Some("yaml")),
            ("main.dart", Some("dart")),
            ("init.lua", Some("lua")),
            ("mix.exs", Some("elixir")),
            ("app.ex", Some("elixir")),
            ("build.zig", Some("zig")),
            ("Main.scala", Some("scala")),
            ("build.sbt", Some("scala")),
            ("script.sc", Some("scala")),
            ("Main.hs", Some("haskell")),
            ("schema.sql", Some("sql")),
            ("Cargo.toml", Some("toml")),
            ("README.md", Some("markdown")),
            ("notes.markdown", Some("markdown")),
            ("main.tf", Some("terraform")),
            ("prod.tfvars", Some("terraform")),
            ("Containerfile", Some("dockerfile")),
            ("api.Dockerfile", Some("dockerfile")),
            ("api.dockerfile", Some("dockerfile")),
            ("dockerfile", None),
            ("Dockerfile.txt", None),
            ("notes.txt", None),
        ];
        for (name, plugin) in cases {
            assert_eq!(for_file(name).map(|found| found.id), plugin, "{name}");
        }
    }
}
