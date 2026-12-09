use reqwest::Url;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SkillLink {
    Repo {
        owner: String,
        repo: String,
        git_ref: Option<String>,
        path: Option<String>,
        skill: Option<String>,
    },
    File {
        url: Url,
    },
    Zip {
        url: Url,
    },
}

impl SkillLink {
    pub fn label(&self) -> String {
        match self {
            Self::Repo {
                owner, repo, path, ..
            } => match path {
                Some(path) => format!("{owner}/{repo}/{path}"),
                None => format!("{owner}/{repo}"),
            },
            Self::File { url } | Self::Zip { url } => url.to_string(),
        }
    }
}

const UNREADABLE: &str = "Mood Code can’t read skills from this link. Paste a GitHub link, owner/repo, a SKILL.md link or a .zip link.";

fn is_owner(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 39
        && !value.starts_with('-')
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '-')
}

fn is_repo(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value.len() <= 100
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.'))
}

fn is_segment(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.' | '@' | '+'))
}

fn is_ref(value: &str) -> bool {
    !value.starts_with('-') && is_segment(value)
}

fn repo_link(owner: &str, repo: &str) -> AppResult<SkillLink> {
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    if !is_owner(owner) || !is_repo(repo) {
        return Err(AppError::msg(UNREADABLE));
    }
    Ok(SkillLink::Repo {
        owner: owner.to_owned(),
        repo: repo.to_owned(),
        git_ref: None,
        path: None,
        skill: None,
    })
}

fn with_skill(link: SkillLink, name: Option<&str>) -> AppResult<SkillLink> {
    let Some(name) = name else { return Ok(link) };
    if !is_segment(name) {
        return Err(AppError::msg(UNREADABLE));
    }
    match link {
        SkillLink::Repo {
            owner,
            repo,
            git_ref,
            path,
            ..
        } => Ok(SkillLink::Repo {
            owner,
            repo,
            git_ref,
            path,
            skill: Some(name.to_owned()),
        }),
        other => Ok(other),
    }
}

fn joined_path(segments: &[&str]) -> AppResult<Option<String>> {
    if segments.iter().any(|segment| !is_segment(segment)) {
        return Err(AppError::msg(UNREADABLE));
    }
    Ok((!segments.is_empty()).then(|| segments.join("/")))
}

fn is_skill_md(segment: &str) -> bool {
    segment.eq_ignore_ascii_case("SKILL.md")
}

fn github_link(segments: &[&str]) -> AppResult<SkillLink> {
    let [owner, repo, rest @ ..] = segments else {
        return Err(AppError::msg(UNREADABLE));
    };
    let SkillLink::Repo {
        owner, repo, skill, ..
    } = repo_link(owner, repo)?
    else {
        return Err(AppError::msg(UNREADABLE));
    };
    let (git_ref, path) = match rest {
        [] => (None, None),
        ["tree", git_ref, path @ ..] if is_ref(git_ref) => (Some(*git_ref), joined_path(path)?),
        ["blob", git_ref, folder @ .., file] if is_ref(git_ref) && is_skill_md(file) => {
            (Some(*git_ref), joined_path(folder)?)
        }
        ["blob", ..] => {
            return Err(AppError::msg(
                "Link to a skill folder or to its SKILL.md file, not to another file.",
            ));
        }
        _ => return Err(AppError::msg(UNREADABLE)),
    };
    Ok(SkillLink::Repo {
        owner,
        repo,
        git_ref: git_ref.map(str::to_owned),
        path,
        skill,
    })
}

fn url_link(url: Url) -> AppResult<SkillLink> {
    if url.scheme() != "https" {
        return Err(AppError::msg("Use an https:// link."));
    }
    let host = url
        .host_str()
        .unwrap_or_default()
        .trim_start_matches("www.")
        .to_ascii_lowercase();
    let segments: Vec<&str> = url
        .path_segments()
        .into_iter()
        .flatten()
        .filter(|segment| !segment.is_empty())
        .collect();
    match host.as_str() {
        "github.com" => github_link(&segments),
        "skills.sh" => match segments.as_slice() {
            [owner, repo] => repo_link(owner, repo),
            [owner, repo, skill] => with_skill(repo_link(owner, repo)?, Some(skill)),
            _ => Err(AppError::msg(UNREADABLE)),
        },
        _ => match segments.last() {
            Some(last) if is_skill_md(last) => Ok(SkillLink::File { url }),
            Some(last) if last.to_ascii_lowercase().ends_with(".zip") => Ok(SkillLink::Zip { url }),
            _ => Err(AppError::msg(UNREADABLE)),
        },
    }
}

fn source_link(source: &str) -> AppResult<SkillLink> {
    let lower = source.to_ascii_lowercase();
    if lower.starts_with("http://") {
        return Err(AppError::msg("Use an https:// link."));
    }
    if lower.starts_with("https://") {
        let url = Url::parse(source).map_err(|_| AppError::msg(UNREADABLE))?;
        return url_link(url);
    }
    if lower.starts_with("github.com/") || lower.starts_with("www.github.com/") {
        return source_link(&format!("https://{source}"));
    }
    if source.contains("://") {
        return Err(AppError::msg("Use an https:// link."));
    }
    let (repo_part, skill) = match source.split_once('@') {
        Some((repo, skill)) => (repo, Some(skill)),
        None => (source, None),
    };
    match repo_part.split('/').collect::<Vec<_>>().as_slice() {
        [owner, repo] => with_skill(repo_link(owner, repo)?, skill),
        _ => Err(AppError::msg(UNREADABLE)),
    }
}

// Install commands such as `npx skills add owner/repo --skill name` are only read for their arguments, never run.
fn command_link(tokens: &[&str]) -> AppResult<SkillLink> {
    let add = tokens
        .iter()
        .position(|token| matches!(*token, "add" | "install" | "i") || token.ends_with("add-skill"))
        .ok_or_else(|| AppError::msg(UNREADABLE))?;
    let mut source: Option<&str> = None;
    let mut skill: Option<&str> = None;
    let mut rest = tokens[add + 1..].iter();
    while let Some(token) = rest.next() {
        if let Some(value) = token.strip_prefix("--skill=") {
            skill = Some(value);
        } else if matches!(*token, "--skill" | "-s") {
            skill = rest.next().copied();
        } else if token.starts_with('-') {
            continue;
        } else if source.is_none() {
            source = Some(*token);
        }
    }
    let source = source.ok_or_else(|| AppError::msg(UNREADABLE))?;
    let link = source_link(source)?;
    match skill {
        Some(skill) => with_skill(link, Some(skill)),
        None => Ok(link),
    }
}

pub fn parse_link(input: &str) -> AppResult<SkillLink> {
    let input = input.trim();
    if input.is_empty() {
        return Err(AppError::msg("Paste a link first."));
    }
    let tokens: Vec<&str> = input.split_whitespace().collect();
    if tokens.len() > 1 {
        command_link(&tokens)
    } else {
        source_link(input)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(
        owner: &str,
        name: &str,
        git_ref: Option<&str>,
        path: Option<&str>,
        skill: Option<&str>,
    ) -> SkillLink {
        SkillLink::Repo {
            owner: owner.into(),
            repo: name.into(),
            git_ref: git_ref.map(Into::into),
            path: path.map(Into::into),
            skill: skill.map(Into::into),
        }
    }

    fn parsed(input: &str) -> SkillLink {
        parse_link(input).unwrap_or_else(|error| panic!("{input}: {error}"))
    }

    #[test]
    fn github_repo_tree_and_blob_links() {
        assert_eq!(
            parsed("https://github.com/anthropics/skills"),
            repo("anthropics", "skills", None, None, None)
        );
        assert_eq!(
            parsed("https://github.com/anthropics/skills.git/"),
            repo("anthropics", "skills", None, None, None)
        );
        assert_eq!(
            parsed("https://github.com/anthropics/skills/tree/main/skills/pdf"),
            repo(
                "anthropics",
                "skills",
                Some("main"),
                Some("skills/pdf"),
                None
            )
        );
        assert_eq!(
            parsed("https://github.com/anthropics/skills/blob/main/skills/pdf/SKILL.md"),
            repo(
                "anthropics",
                "skills",
                Some("main"),
                Some("skills/pdf"),
                None
            )
        );
        assert_eq!(
            parsed("github.com/anthropics/skills"),
            repo("anthropics", "skills", None, None, None)
        );
        assert_eq!(
            parsed("https://github.com/o/r/blob/main/SKILL.md"),
            repo("o", "r", Some("main"), None, None)
        );
    }

    #[test]
    fn owner_repo_lines_and_install_commands() {
        assert_eq!(
            parsed("vercel-labs/agent-skills"),
            repo("vercel-labs", "agent-skills", None, None, None)
        );
        assert_eq!(
            parsed("vercel-labs/agent-skills@web-design"),
            repo(
                "vercel-labs",
                "agent-skills",
                None,
                None,
                Some("web-design")
            )
        );
        assert_eq!(
            parsed("npx skills add vercel-labs/agent-skills"),
            repo("vercel-labs", "agent-skills", None, None, None)
        );
        assert_eq!(
            parsed("npx skills add vercel-labs/agent-skills --skill web-design -g"),
            repo(
                "vercel-labs",
                "agent-skills",
                None,
                None,
                Some("web-design")
            )
        );
        assert_eq!(
            parsed("pnpm dlx skills add https://github.com/o/r/tree/main/a"),
            repo("o", "r", Some("main"), Some("a"), None)
        );
        assert_eq!(
            parsed("https://skills.sh/vercel-labs/agent-skills/web-design"),
            repo(
                "vercel-labs",
                "agent-skills",
                None,
                None,
                Some("web-design")
            )
        );
    }

    #[test]
    fn direct_files_and_zips() {
        assert!(matches!(
            parsed("https://raw.githubusercontent.com/o/r/main/pdf/SKILL.md"),
            SkillLink::File { .. }
        ));
        assert!(matches!(
            parsed("https://example.com/skills/pdf.zip"),
            SkillLink::Zip { .. }
        ));
    }

    #[test]
    fn refuses_unsafe_or_unknown_links() {
        for input in [
            "",
            "http://github.com/o/r",
            "file:///etc/passwd",
            "https://example.com/readme.md",
            "https://github.com/o",
            "https://github.com/o/r/tree/main/../../etc",
            "https://github.com/o/r/blob/main/src/index.ts",
            "../r",
            "o/r/x",
            "-o/r",
            "rm -rf /",
        ] {
            assert!(parse_link(input).is_err(), "{input} should be refused");
        }
    }
}
