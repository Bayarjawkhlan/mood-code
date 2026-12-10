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
}

#[derive(Debug)]
pub struct Download {
    pub arm: Option<Release>,
    pub intel: Option<Release>,
}

impl Download {
    pub fn release(&self) -> Option<&Release> {
        if cfg!(target_arch = "aarch64") {
            self.arm.as_ref()
        } else {
            self.intel.as_ref()
        }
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
    // Wave 2: listed, not installable yet.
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
    // A wave-2 language stays Coming soon until every one of its tools can be installed.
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

const fn planned(id: &'static str, name: &'static str, roles: &'static [Role]) -> Tool {
    Tool {
        id,
        name,
        roles,
        install: Install::Planned,
        needs: None,
        binary: "",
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

// Checksums are the ones each source publishes (GitHub asset digests, PyPI, Eclipse and JetBrains `.sha256` files);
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
                install: Install::Download(Download {
                    arm: Some(crate::lsp::resolve::SERVER_RELEASE),
                    intel: Some(crate::lsp::resolve::SERVER_RELEASE),
                }),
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
                    arm: Some(release(
                        "Ruff",
                        "0.17.6",
                        "ruff",
                        "ruff",
                        "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-aarch64-apple-darwin.tar.gz",
                        "72a886253072cd1bb6a5978a33a5a7add848ee315a8b0f1589f164a11c26328d",
                        9_496_139,
                        Archive::TarGz("ruff-aarch64-apple-darwin/ruff"),
                    )),
                    intel: Some(release(
                        "Ruff",
                        "0.17.6",
                        "ruff",
                        "ruff",
                        "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-x86_64-apple-darwin.tar.gz",
                        "5e554db9c2663e1b84911446cab0a9fd4aa6d9a14dc751a4869d2f92209dcb70",
                        10_124_482,
                        Archive::TarGz("ruff-x86_64-apple-darwin/ruff"),
                    )),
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
                    arm: Some(release(
                        "golangci-lint",
                        "2.16.0",
                        "golangci-lint",
                        "golangci-lint",
                        "https://github.com/golangci/golangci-lint/releases/download/v2.16.0/golangci-lint-2.16.0-darwin-arm64.tar.gz",
                        "8f3104e0d219eab74e020263cc3b7a19f5b8868bbf4778ccce2eaaa86bfe5bcf",
                        14_962_776,
                        Archive::TarGz("golangci-lint-2.16.0-darwin-arm64/golangci-lint"),
                    )),
                    intel: Some(release(
                        "golangci-lint",
                        "2.16.0",
                        "golangci-lint",
                        "golangci-lint",
                        "https://github.com/golangci/golangci-lint/releases/download/v2.16.0/golangci-lint-2.16.0-darwin-amd64.tar.gz",
                        "7710ab59de86192b35ec8426689c2f872a76ee4bd9bb32d1b5250a46bcdbe073",
                        16_113_161,
                        Archive::TarGz("golangci-lint-2.16.0-darwin-amd64/golangci-lint"),
                    )),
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
                    arm: Some(release(
                        "rust-analyzer",
                        "2026-12-07",
                        "rust-analyzer",
                        "rust-analyzer",
                        "https://github.com/rust-lang/rust-analyzer/releases/download/2026-12-07/rust-analyzer-aarch64-apple-darwin.gz",
                        "47d30cff7d3437433e55f182fa60f44a5a71ae7133c177617140a59202adf2ae",
                        14_395_982,
                        Archive::Gz,
                    )),
                    intel: Some(release(
                        "rust-analyzer",
                        "2026-12-07",
                        "rust-analyzer",
                        "rust-analyzer",
                        "https://github.com/rust-lang/rust-analyzer/releases/download/2026-12-07/rust-analyzer-x86_64-apple-darwin.gz",
                        "18a5a622ff6f14b01660d82636b5ea8fd65347099c0dddd10cf6876589c043da",
                        15_092_364,
                        Archive::Gz,
                    )),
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
                    arm: Some(release(
                        "google-java-format",
                        "2.0.0",
                        "google-java-format",
                        "google-java-format",
                        "https://github.com/google/google-java-format/releases/download/v2.0.0/google-java-format_darwin-arm64",
                        "04b13ad486bcc29ef64f7168c2d3eb330e73ae458610ba5bcf44f6018b655dc4",
                        31_549_264,
                        Archive::Binary,
                    )),
                    intel: None,
                }),
                needs: None,
                binary: "google-java-format",
            },
            Tool {
                id: "jdtls",
                name: "Eclipse JDT LS",
                roles: LS_LINT,
                install: Install::Download(Download {
                    arm: Some(JDTLS),
                    intel: Some(JDTLS),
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
                    arm: Some(release(
                        "ktlint",
                        "2.0.0",
                        "ktlint",
                        "ktlint",
                        "https://github.com/pinterest/ktlint/releases/download/2.0.0/ktlint_darwin-arm64",
                        "748018a66c540f79382e5977e0dac430b834d8c09e810424fa54afc489e2076d",
                        45_941_072,
                        Archive::Binary,
                    )),
                    intel: Some(release(
                        "ktlint",
                        "2.0.0",
                        "ktlint",
                        "ktlint",
                        "https://github.com/pinterest/ktlint/releases/download/2.0.0/ktlint",
                        "863fb449dff3d682a28eef9d00efec86e7da80228a413a11d235eda7472478e5",
                        98_858_855,
                        Archive::Binary,
                    )),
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
                    arm: Some(release(
                        "Kotlin LSP",
                        "0.0.162",
                        "kotlin-lsp",
                        "kotlin-lsp.sh",
                        "https://download.jetbrains.com/language-server/kotlin-server/271.3588.0/kotlin-server-0.0.162-mac-aarch64.vsix",
                        "90acb886dac18a0ea89a1768a2f701b0b6336da1770a0fac237bdde669fb950f",
                        368_128_479,
                        Archive::ZipTree("extension/server/"),
                    )),
                    intel: Some(release(
                        "Kotlin LSP",
                        "0.0.162",
                        "kotlin-lsp",
                        "kotlin-lsp.sh",
                        "https://download.jetbrains.com/language-server/kotlin-server/271.3588.0/kotlin-server-0.0.162-mac-amd64.vsix",
                        "c8fdd9f4e123d2eabcfbb659bbdb700ab5a467f5d8d200369b870987d8cd0701",
                        369_897_694,
                        Archive::ZipTree("extension/server/"),
                    )),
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
                    arm: Some(release(
                        "clang-format",
                        "23.1.5",
                        "clang-format",
                        "clang-format",
                        "https://files.pythonhosted.org/packages/0a/a9/3a17b3eac861ae4d67dd1bed59672028ac66007da056691553ab6cfa1be5/clang_format-23.1.5-py2.py3-none-macosx_11_0_arm64.whl",
                        "3fb740335d939dd02252cd5075050fc8858466b16cf9c1efa2f52da3baa816a7",
                        1_552_318,
                        Archive::Zip("clang_format/data/bin/clang-format"),
                    )),
                    intel: Some(release(
                        "clang-format",
                        "23.1.5",
                        "clang-format",
                        "clang-format",
                        "https://files.pythonhosted.org/packages/61/b0/a1d8cd44d504469b4e11d39bb56b7201f8680cbf611d22c8aa3b29cc57fd/clang_format-23.1.5-py2.py3-none-macosx_10_9_x86_64.whl",
                        "32ec7498f9f1672dff2e65624cf317a1fd64e48a4f582d6c172d440c511bff00",
                        1_565_137,
                        Archive::Zip("clang_format/data/bin/clang-format"),
                    )),
                }),
                needs: None,
                binary: "clang-format",
            },
            Tool {
                id: "clangd",
                name: "clangd",
                roles: LS_LINT,
                install: Install::Download(Download {
                    arm: Some(release(
                        "clangd",
                        "22.1.1",
                        "clangd",
                        "bin/clangd",
                        "https://files.pythonhosted.org/packages/da/78/c231701a2a90c332608f792427aa6deddc1c7fcea2c7feba5fcab1bb2312/clangd-22.1.1-py2.py3-none-macosx_11_0_arm64.whl",
                        "1e11c1797f57b74e834afbdb6b9b87695d4ef239109a94885d267d3596eafd67",
                        18_262_016,
                        Archive::ZipTree("clangd/data/"),
                    )),
                    intel: Some(release(
                        "clangd",
                        "22.1.1",
                        "clangd",
                        "bin/clangd",
                        "https://files.pythonhosted.org/packages/d1/51/d475509496af0421c4625cd18182ed42759bd4d4386aef7a7d409efeef1b/clangd-22.1.1-py2.py3-none-macosx_10_13_x86_64.whl",
                        "8ee579fb05ba39806d557c9466d1e87379429b1ca198c99d670ad03c74400011",
                        18_971_390,
                        Archive::ZipTree("clangd/data/"),
                    )),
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
                    arm: Some(SWIFTLINT),
                    intel: Some(SWIFTLINT),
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
                install: Install::Download(Download {
                    arm: Some(PHP_CS_FIXER),
                    intel: Some(PHP_CS_FIXER),
                }),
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
                install: Install::Download(Download {
                    arm: Some(PHPSTAN),
                    intel: Some(PHPSTAN),
                }),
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
                    arm: Some(release(
                        "shfmt",
                        "3.15.0",
                        "shfmt",
                        "shfmt",
                        "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt_v3.15.0_darwin_arm64",
                        "f47c095e05b61181986ae2043ff5025b6b7232ac194a75f519ab3f8e364653a9",
                        3_493_026,
                        Archive::Binary,
                    )),
                    intel: Some(release(
                        "shfmt",
                        "3.15.0",
                        "shfmt",
                        "shfmt",
                        "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt_v3.15.0_darwin_amd64",
                        "443074cbeda9421d3733e33f2600f918f92a0e3386dfd012379a7c933f06e89d",
                        3_695_184,
                        Archive::Binary,
                    )),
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
                    arm: Some(release(
                        "ShellCheck",
                        "0.12.0",
                        "shellcheck",
                        "shellcheck",
                        "https://github.com/koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.darwin.aarch64.tar.gz",
                        "c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307",
                        9_515_534,
                        Archive::TarGz("shellcheck-v0.12.0/shellcheck"),
                    )),
                    intel: Some(release(
                        "ShellCheck",
                        "0.12.0",
                        "shellcheck",
                        "shellcheck",
                        "https://github.com/koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.darwin.x86_64.tar.gz",
                        "5d7d970bb3b1f4bbc085bb832931732628969873df9e13678cd0204ab540fc65",
                        1_903_365,
                        Archive::TarGz("shellcheck-v0.12.0/shellcheck"),
                    )),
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
            planned("dart-format", "dart format", F),
            planned("dart-analysis-server", "Dart analysis server", LS_LINT),
        ],
    ),
    language!(
        "lua",
        "Lua",
        2,
        &["lua"],
        &[],
        &[
            planned("stylua", "StyLua", F),
            planned("lua-language-server", "lua-language-server", LS),
        ],
    ),
    language!(
        "elixir",
        "Elixir",
        2,
        &["ex", "exs"],
        &[],
        &[
            planned("mix-format", "mix format", F),
            planned("elixir-ls", "ElixirLS", LS),
            planned("credo", "Credo", LINT),
        ],
    ),
    language!(
        "zig",
        "Zig",
        2,
        &["zig"],
        &[],
        &[planned("zig-fmt", "zig fmt", F), planned("zls", "ZLS", LS)],
    ),
    language!(
        "scala",
        "Scala",
        2,
        &["scala", "sc", "sbt"],
        &[],
        &[
            planned("scalafmt", "scalafmt", F),
            planned("metals", "Metals", LS)
        ],
    ),
    language!(
        "haskell",
        "Haskell",
        2,
        &["hs", "lhs"],
        &[],
        &[
            planned("ormolu", "Ormolu", F),
            planned("hls", "haskell-language-server", LS),
        ],
    ),
    language!(
        "sql",
        "SQL",
        2,
        &["sql"],
        &[],
        &[
            planned("sql-formatter", "sql-formatter", F),
            planned("sqls", "sqls", LS),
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
        &[planned(
            "taplo",
            "Taplo",
            &[Role::Formatter, Role::LanguageServer]
        )],
    ),
    language!(
        "markdown",
        "Markdown",
        2,
        &["md", "markdown"],
        &[],
        &[
            planned("prettier", "Prettier", F),
            planned("marksman", "marksman", LS)
        ],
    ),
    language!(
        "terraform",
        "Terraform",
        2,
        &["tf", "tfvars"],
        &[],
        &[
            planned("terraform-fmt", "terraform fmt", F),
            planned("terraform-ls", "terraform-ls", LS),
            planned("tflint", "tflint", LINT),
        ],
    ),
    language!(
        "dockerfile",
        "Dockerfile",
        2,
        &["dockerfile"],
        &["Dockerfile", "Containerfile"],
        &[
            planned(
                "dockerfile-language-server",
                "dockerfile-language-server",
                LS
            ),
            planned("hadolint", "hadolint", LINT),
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
            install: Install::Download(Download {
                arm: Some(CATPPUCCIN),
                intel: Some(CATPPUCCIN),
            }),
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
            install: Install::Download(Download {
                arm: Some(SYMBOLS),
                intel: Some(SYMBOLS),
            }),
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
            install: Install::Download(Download {
                arm: Some(VSCODE_ICONS),
                intel: Some(VSCODE_ICONS),
            }),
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
            install: Install::Download(Download {
                arm: Some(SETI),
                intel: Some(SETI),
            }),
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

// rustup components take no version, so they have none.
pub fn pinned_version(commands: &[&'static str]) -> Option<&'static str> {
    commands.iter().find_map(|command| {
        let mut words = command.split_whitespace();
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
        assert_eq!(installable.len(), 15);
        assert_eq!(planned.len(), 11);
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
    fn ids_are_unique_and_every_wave_one_plugin_can_be_installed() {
        let mut ids: Vec<_> = CATALOG.iter().map(|plugin| plugin.id).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
        for plugin in CATALOG.iter().filter(|plugin| plugin.wave == 1) {
            assert!(!plugin.tools.is_empty(), "{}", plugin.id);
            for tool in plugin.tools {
                assert!(!matches!(tool.install, Install::Planned), "{}", tool.id);
            }
            let mut tools: Vec<_> = plugin.tools.iter().map(|tool| tool.id).collect();
            tools.dedup();
            assert_eq!(tools.len(), plugin.tools.len(), "{}", plugin.id);
        }
        let mut ready = Vec::new();
        for plugin in CATALOG.iter().filter(|plugin| plugin.wave == 2) {
            let planned = plugin
                .tools
                .iter()
                .filter(|tool| matches!(tool.install, Install::Planned))
                .count();
            assert!(
                planned == 0 || planned == plugin.tools.len(),
                "{}",
                plugin.id
            );
            if planned == 0 {
                ready.push(plugin.id);
            }
        }
        assert_eq!(ready, ["html-css", "json", "yaml"]);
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

    #[test]
    fn every_pinned_download_has_a_sha256_size_and_official_source() {
        for plugin in CATALOG {
            for tool in plugin.tools {
                let Install::Download(download) = &tool.install else {
                    continue;
                };
                for release in download.arm.iter().chain(download.intel.iter()) {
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
                        let pinned = command.contains("@v")
                            || command.contains("--version ")
                            || command.contains(" -v ")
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
    }

    fn plugin_tool(plugin: &str, tool: &str) -> &'static Tool {
        super::plugin(plugin)
            .and_then(|found| found.tool(tool))
            .unwrap()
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
            ("notes.txt", None),
        ];
        for (name, plugin) in cases {
            assert_eq!(for_file(name).map(|found| found.id), plugin, "{name}");
        }
    }
}
