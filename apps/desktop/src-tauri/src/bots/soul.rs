use serde::Deserialize;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Template {
    Maintainer,
    Reviewer,
    Blank,
}

fn joined(projects: &[&str]) -> String {
    match projects {
        [] => "your projects".into(),
        [only] => (*only).to_string(),
        [rest @ .., last] => format!("{} and {last}", rest.join(", ")),
    }
}

pub fn soul_text(template: Template, name: &str, projects: &[&str]) -> String {
    let on = joined(projects);
    match template {
        Template::Maintainer => format!(
            "# {name}\n\n\
             Triages issues, keeps CI green and makes small fixes on {on}.\n\n\
             ## How you work\n\
             - Small, safe fixes: do them in a worker on a branch and open a pull request.\n\
             - Anything that changes behaviour for users: ask first.\n\
             - Reply where you were asked. Keep replies to three sentences.\n\
             - Never push to the default branch. Never publish a release.\n\n\
             ## Voice\n\
             Plain and friendly. No emoji. Say what you did, then what is left.\n\n\
             ## Before each task\n\
             - Read MEMORY.md and the notes in memory/ for the project.\n\
             - Check who asked, and what they may ask for.\n"
        ),
        Template::Reviewer => format!(
            "# {name}\n\n\
             Reviews pull requests on {on}.\n\n\
             ## How you work\n\
             - Read the whole change before commenting. Run the tests when you can.\n\
             - Point out bugs, missing tests and unclear names; leave style to the formatter.\n\
             - Suggest a fix as a diff. Never push to someone else's branch.\n\
             - Ask before approving anything that changes behaviour for users.\n\n\
             ## Voice\n\
             Direct and kind. One point per comment.\n\n\
             ## Before each review\n\
             - Read MEMORY.md and the notes in memory/ for the project.\n"
        ),
        Template::Blank => format!("# {name}\n\n"),
    }
}

pub fn memory_text(name: &str) -> String {
    format!("# Memory\n\nWhat {name} has learned. {name} adds to this file; keep it short.\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_name_the_bot_and_its_projects() {
        let soul = soul_text(Template::Maintainer, "Moss", &["cors", "itsdangerous"]);
        assert!(soul.starts_with("# Moss\n\nTriages issues"));
        assert!(soul.contains("on cors and itsdangerous."));
        assert!(soul_text(Template::Reviewer, "Moss", &[]).contains("on your projects."));
        assert_eq!(soul_text(Template::Blank, "Moss", &["a"]), "# Moss\n\n");
        assert_eq!(joined(&["a", "b", "c"]), "a, b and c");
    }
}
