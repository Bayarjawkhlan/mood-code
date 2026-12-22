use serde::{Deserialize, Serialize};

use super::events::{GithubEvent, Happening, same_repo};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FilterField {
    Author,
    Title,
    BaseBranch,
    HeadBranch,
    Label,
    Draft,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FilterOp {
    Is,
    IsNot,
    Contains,
    StartsWith,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub field: FilterField,
    pub op: FilterOp,
    pub value: String,
}

impl Filter {
    pub fn is(field: FilterField, value: &str) -> Self {
        Self {
            field,
            op: FilterOp::Is,
            value: value.to_string(),
        }
    }

    fn reads_branches(&self) -> bool {
        matches!(
            self.field,
            FilterField::BaseBranch | FilterField::HeadBranch
        )
    }

    fn matches(&self, happening: &Happening) -> bool {
        let wanted = self.value.trim().to_lowercase();
        let values: Vec<String> = match self.field {
            FilterField::Author => happening.creator.iter().cloned().collect(),
            FilterField::Title => happening.title.iter().cloned().collect(),
            FilterField::BaseBranch => happening.base.iter().cloned().collect(),
            FilterField::HeadBranch => happening.head.iter().cloned().collect(),
            FilterField::Label if happening.event == GithubEvent::IssueLabeled => {
                happening.label.iter().cloned().collect()
            }
            FilterField::Label => happening.labels.clone(),
            FilterField::Draft => vec![happening.draft.unwrap_or(false).to_string()],
        };
        let any = |test: fn(&str, &str) -> bool| {
            values
                .iter()
                .any(|value| test(&value.trim().to_lowercase(), &wanted))
        };
        match self.op {
            FilterOp::Is => any(|value, wanted| value == wanted),
            FilterOp::IsNot => !any(|value, wanted| value == wanted),
            FilterOp::Contains => any(|value, wanted| value.contains(wanted)),
            FilterOp::StartsWith => any(|value, wanted| value.starts_with(wanted)),
        }
    }
}

// `login` is the signed-in `gh` account: a review request counts only when it asks for that person.
pub fn matches(
    event: GithubEvent,
    repos: &[String],
    filters: &[Filter],
    happening: &Happening,
    login: Option<&str>,
) -> bool {
    let for_owner = event != GithubEvent::ReviewRequested
        || matches!(
            (login, happening.reviewer.as_deref()),
            (Some(login), Some(reviewer)) if login.eq_ignore_ascii_case(reviewer)
        );
    event == happening.event
        && for_owner
        && repos.iter().any(|repo| same_repo(repo, &happening.repo))
        && filters.iter().all(|filter| filter.matches(happening))
}

// GitHub's issue events name the pull request without its branches.
pub fn needs_pull(filters: &[Filter], happening: &Happening) -> bool {
    happening.is_pr
        && happening.base.is_none()
        && happening.number.is_some()
        && filters.iter().any(Filter::reads_branches)
}

#[cfg(test)]
mod tests {
    use super::super::events::tests::fixture;
    use super::super::events::{Endpoint, happenings};
    use super::*;

    fn filter(field: FilterField, op: FilterOp, value: &str) -> Filter {
        Filter {
            field,
            op,
            value: value.into(),
        }
    }

    fn pulls() -> Vec<Happening> {
        happenings(Endpoint::Pulls, "rs/cors", "", &fixture("pulls.json"))
    }

    fn opened(filters: &[Filter], happening: &Happening) -> bool {
        matches(
            GithubEvent::PullRequestOpened,
            &["RS/cors".into()],
            filters,
            happening,
            Some("narangerelt"),
        )
    }

    #[test]
    fn every_filter_must_match() {
        let mut pull = pulls().remove(0);
        pull.labels = vec!["Bug".into(), "help wanted".into()];
        assert!(opened(&[], &pull));
        for (field, op, value) in [
            (FilterField::Author, FilterOp::Is, "ANA-K"),
            (FilterField::Author, FilterOp::IsNot, "dependabot[bot]"),
            (FilterField::Title, FilterOp::Contains, "preflight"),
            (FilterField::Title, FilterOp::StartsWith, "rate"),
            (FilterField::BaseBranch, FilterOp::Is, "main"),
            (FilterField::HeadBranch, FilterOp::StartsWith, "ana/"),
            (FilterField::Label, FilterOp::Is, "bug"),
            (FilterField::Label, FilterOp::IsNot, "wontfix"),
            (FilterField::Label, FilterOp::Contains, "help"),
            (FilterField::Draft, FilterOp::Is, "false"),
        ] {
            assert!(
                opened(&[filter(field, op, value)], &pull),
                "{field:?} {op:?} {value}"
            );
        }
        for (field, op, value) in [
            (FilterField::Author, FilterOp::Is, "ana"),
            (FilterField::Author, FilterOp::IsNot, "ana-k"),
            (FilterField::Title, FilterOp::StartsWith, "preflight"),
            (FilterField::BaseBranch, FilterOp::Is, "ana/preflight"),
            (FilterField::Label, FilterOp::IsNot, "BUG"),
            (FilterField::Draft, FilterOp::Is, "true"),
        ] {
            assert!(
                !opened(&[filter(field, op, value)], &pull),
                "{field:?} {op:?} {value}"
            );
        }
        let both = [
            filter(FilterField::BaseBranch, FilterOp::Is, "main"),
            filter(FilterField::Author, FilterOp::Is, "someone"),
        ];
        assert!(!opened(&both, &pull));
    }

    #[test]
    fn a_missing_value_only_passes_is_not() {
        let mut pull = pulls().remove(0);
        pull.title = None;
        pull.labels.clear();
        for field in [FilterField::Title, FilterField::Label] {
            assert!(!opened(&[filter(field, FilterOp::Is, "x")], &pull));
            assert!(!opened(&[filter(field, FilterOp::Contains, "")], &pull));
            assert!(opened(&[filter(field, FilterOp::IsNot, "x")], &pull));
        }
    }

    #[test]
    fn the_event_and_the_repository_must_match() {
        let pull = pulls().remove(0);
        let at = |event, repo: &str| matches(event, &[repo.into()], &[], &pull, None);
        assert!(at(GithubEvent::PullRequestOpened, "rs/cors"));
        assert!(!at(GithubEvent::PullRequestMerged, "rs/cors"));
        assert!(!at(GithubEvent::PullRequestOpened, "rs/other"));
    }

    #[test]
    fn a_review_request_is_for_the_signed_in_account_and_may_need_its_branches() {
        let events = happenings(
            Endpoint::Events,
            "rs/cors",
            "",
            &fixture("issue-events.json"),
        );
        let request = events
            .iter()
            .find(|event| event.reviewer.as_deref() == Some("narangerelt"))
            .unwrap();
        let asked = |login| {
            matches(
                GithubEvent::ReviewRequested,
                &["rs/cors".into()],
                &[],
                request,
                login,
            )
        };
        assert!(asked(Some("Narangerelt")));
        assert!(!asked(Some("ana-k")));
        assert!(!asked(None));
        let on_main = [Filter::is(FilterField::BaseBranch, "main")];
        assert!(needs_pull(&on_main, request));
        assert!(!needs_pull(&[], request));
        assert!(!needs_pull(&on_main, &pulls()[0]));
    }
}
