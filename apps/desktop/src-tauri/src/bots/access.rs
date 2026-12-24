use serde::{Deserialize, Serialize};

use crate::agents::Access;
use crate::automation::github::events::{repo_of, same_repo};
use crate::automation::outside;
use crate::connections::Service;
use crate::error::{AppError, AppResult};

const ASKERS_MAX: usize = 100;
const REPOS_MAX: usize = 20;
const LOGIN_MAX: usize = 39;
const CAN_ASK_FOR_MAX_CHARS: usize = 200;
const AT_ONCE_MAX: u8 = 10;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Channel {
    Github,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Asker {
    pub login: String,
    pub channels: Vec<Channel>,
    pub max_access: Access,
    #[serde(default)]
    pub can_ask_for: String,
}

// Someone in Linear or Slack. The service's own id says who it is; the name is only shown.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub service: Service,
    pub id: String,
    pub name: String,
    pub max_access: Access,
    #[serde(default)]
    pub can_ask_for: String,
}

// One entry this version cannot read must not cost the bot, or let anybody else in.
pub fn readable_people<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Vec<Person>, D::Error> {
    let raw = Vec::<serde_json::Value>::deserialize(from)?;
    Ok(raw
        .into_iter()
        .filter_map(|person| serde_json::from_value(person).ok())
        .collect())
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GithubChannel {
    pub enabled: bool,
    pub repos: Vec<String>,
    // How many requests without a trigger run at the same time. The page queues the others.
    #[serde(default = "default_at_once")]
    pub at_once: u8,
}

fn default_at_once() -> u8 {
    2
}

impl Default for GithubChannel {
    fn default() -> Self {
        Self {
            enabled: false,
            repos: vec![],
            at_once: default_at_once(),
        }
    }
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AccessDraft {
    pub askers: Vec<Asker>,
    #[serde(default)]
    pub people: Vec<Person>,
    pub github: GithubChannel,
    // Lets other people ask even when the bot's agent can read any file on this Mac.
    #[serde(default)]
    pub open_reads: bool,
}

pub fn rank(access: Access) -> u8 {
    match access {
        Access::Supervised => 0,
        Access::AutoEdits => 1,
        Access::Auto => 2,
        Access::Full => 3,
    }
}

pub fn lower(a: Access, b: Access) -> Access {
    if rank(a) <= rank(b) { a } else { b }
}

// GitHub logins: 1-39 letters, digits or single hyphens, never at either end.
pub fn is_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= LOGIN_MAX
        && !login.starts_with('-')
        && !login.ends_with('-')
        && !login.contains("--")
        && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn login_of(raw: &str) -> AppResult<String> {
    let login = raw.trim().trim_start_matches('@');
    if is_login(login) {
        Ok(login.to_string())
    } else {
        Err(AppError::msg(format!("{raw} is not a GitHub username")))
    }
}

fn tidy_can_ask_for(text: &str) -> String {
    let words: Vec<&str> = text.split_whitespace().collect();
    words
        .join(" ")
        .chars()
        .take(CAN_ASK_FOR_MAX_CHARS)
        .collect()
}

fn is_person_id(service: Service, id: &str) -> bool {
    match service {
        Service::Slack => crate::connections::slack::is_user(id),
        Service::Linear => uuid::Uuid::try_parse(id).is_ok(),
    }
}

fn checked_people(people: Vec<Person>, others_max: Access) -> AppResult<Vec<Person>> {
    let mut known: Vec<Person> = Vec::new();
    for person in people {
        let name = outside::field(Some(&person.name)).unwrap_or_else(|| person.id.clone());
        if !is_person_id(person.service, &person.id) {
            let service = person.service.name();
            return Err(AppError::msg(format!("{name} is not a {service} user")));
        }
        if known
            .iter()
            .any(|other| other.service == person.service && other.id == person.id)
        {
            return Err(AppError::msg(format!("{name} is on the list twice")));
        }
        known.push(Person {
            name,
            max_access: lower(person.max_access, others_max),
            can_ask_for: tidy_can_ask_for(&person.can_ask_for),
            ..person
        });
    }
    Ok(known)
}

// The list as it is stored: real logins and repositories, each once, and no one above the bot's others' access.
pub fn checked(draft: AccessDraft, others_max: Access) -> AppResult<AccessDraft> {
    if draft.askers.len() + draft.people.len() > ASKERS_MAX {
        return Err(AppError::msg(format!(
            "Who can ask can have at most {ASKERS_MAX} people"
        )));
    }
    let mut askers: Vec<Asker> = Vec::new();
    for asker in draft.askers {
        let login = login_of(&asker.login)?;
        if askers
            .iter()
            .any(|known| known.login.eq_ignore_ascii_case(&login))
        {
            return Err(AppError::msg(format!("{login} is on the list twice")));
        }
        let mut channels = asker.channels;
        channels.dedup();
        if channels.is_empty() {
            channels.push(Channel::Github);
        }
        askers.push(Asker {
            login,
            channels,
            max_access: lower(asker.max_access, others_max),
            can_ask_for: tidy_can_ask_for(&asker.can_ask_for),
        });
    }
    if draft.github.repos.len() > REPOS_MAX {
        return Err(AppError::msg(format!(
            "A bot can listen on at most {REPOS_MAX} repositories"
        )));
    }
    let mut repos: Vec<String> = Vec::new();
    for raw in &draft.github.repos {
        let repo = repo_of(raw)?;
        if !repos.iter().any(|known| same_repo(known, &repo)) {
            repos.push(repo);
        }
    }
    Ok(AccessDraft {
        askers,
        people: checked_people(draft.people, others_max)?,
        github: GithubChannel {
            enabled: draft.github.enabled,
            repos,
            at_once: draft.github.at_once.clamp(1, AT_ONCE_MAX),
        },
        open_reads: draft.open_reads,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub enum Admission {
    // The owner's GitHub account. Agents on this Mac post from it too, and GitHub does not say which of the two wrote.
    OwnerAccount,
    // Something the owner's account did that asks for nothing by itself: the trigger's instructions are the request.
    OwnEvent,
    Asker { access: Access, can_ask_for: String },
}

impl Admission {
    pub fn access(&self) -> Access {
        match self {
            Self::OwnerAccount | Self::OwnEvent => Access::Supervised,
            Self::Asker { access, .. } => *access,
        }
    }
}

// The gate every outside request passes before a prompt is built. `owner` is the signed-in `gh` login; None means
// nobody, not even the owner, can be recognised, so nothing is admitted.
pub fn admit(
    askers: &[Asker],
    access_others_max: Access,
    owner: Option<&str>,
    channel: Channel,
    author: &str,
) -> Option<Admission> {
    let owner = owner.filter(|login| is_login(login))?;
    if !is_login(author) {
        return None;
    }
    if author.eq_ignore_ascii_case(owner) {
        return Some(Admission::OwnerAccount);
    }
    askers
        .iter()
        .find(|asker| asker.login.eq_ignore_ascii_case(author) && asker.channels.contains(&channel))
        .map(|asker| Admission::Asker {
            access: lower(asker.max_access, access_others_max),
            can_ask_for: asker.can_ask_for.clone(),
        })
}

// The gate of Linear and Slack. Only the id counts: a name or an address can be changed to somebody else's.
pub fn admit_person(
    people: &[Person],
    access_others_max: Access,
    service: Service,
    id: &str,
) -> Option<Admission> {
    people
        .iter()
        .find(|person| person.service == service && person.id == id && is_person_id(service, id))
        .map(|person| Admission::Asker {
            access: lower(person.max_access, access_others_max),
            can_ask_for: person.can_ask_for.clone(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn eve(service: Service, id: &str) -> Person {
        Person {
            service,
            id: id.into(),
            name: "Ana".into(),
            max_access: Access::Full,
            can_ask_for: String::new(),
        }
    }

    #[test]
    fn a_person_is_known_by_the_id_of_their_service_alone() {
        let people = [eve(Service::Slack, "U123")];
        let gate = |service, id: &str| admit_person(&people, Access::AutoEdits, service, id);
        assert_eq!(
            gate(Service::Slack, "U123").map(|admission| admission.access()),
            Some(Access::AutoEdits)
        );
        for id in ["Ana", "u123", "U1234", "U12", "", "ana@example.com"] {
            assert_eq!(gate(Service::Slack, id), None, "{id}");
        }
        assert_eq!(gate(Service::Linear, "U123"), None);
        assert_eq!(
            admit_person(&[eve(Service::Slack, "")], Access::Full, Service::Slack, ""),
            None
        );
    }

    #[test]
    fn only_real_ids_get_on_the_list_and_nobody_above_the_others() {
        let draft = |people| AccessDraft {
            askers: vec![],
            people,
            github: GithubChannel::default(),
            open_reads: false,
        };
        let id = "6f9619ff-8b86-4d01-b42d-00cf4fc964ff";
        let people = vec![eve(Service::Slack, "U123"), eve(Service::Linear, id)];
        let tidy = checked(draft(people), Access::Supervised).unwrap();
        assert!(
            tidy.people
                .iter()
                .all(|person| person.max_access == Access::Supervised)
        );
        for bad in [
            vec![eve(Service::Slack, "Ana")],
            vec![eve(Service::Linear, "U123")],
            vec![eve(Service::Slack, "U123"), eve(Service::Slack, "U123")],
        ] {
            assert!(checked(draft(bad), Access::Full).is_err());
        }
    }

    fn ana(max_access: Access) -> Asker {
        Asker {
            login: "ana-k".into(),
            channels: vec![Channel::Github],
            max_access,
            can_ask_for: "Code changes in cors".into(),
        }
    }

    fn gate(askers: &[Asker], owner: Option<&str>, author: &str) -> Option<Admission> {
        admit(askers, Access::Supervised, owner, Channel::Github, author)
    }

    #[test]
    fn someone_not_on_the_list_is_never_admitted() {
        let askers = [ana(Access::Supervised)];
        for author in [
            "tomasz",
            "ana-k2",
            "ana",
            "",
            "ana-k[bot]",
            "vercel[bot]",
            "-ana-k",
        ] {
            assert_eq!(gate(&askers, Some("narangerelt"), author), None, "{author}");
        }
        assert_eq!(gate(&[], Some("narangerelt"), "ana-k"), None);
    }

    #[test]
    fn the_owners_account_is_admitted_but_never_above_supervised() {
        let listed = Asker {
            login: "narangerelt".into(),
            ..ana(Access::Full)
        };
        for askers in [vec![], vec![listed]] {
            let admitted = admit(
                &askers,
                Access::Full,
                Some("Narangerelt"),
                Channel::Github,
                "narangerelt",
            )
            .unwrap();
            assert_eq!(admitted, Admission::OwnerAccount);
            assert_eq!(admitted.access(), Access::Supervised);
        }
    }

    #[test]
    fn without_a_known_owner_nobody_is_admitted() {
        let askers = [ana(Access::Supervised)];
        assert_eq!(gate(&askers, None, "ana-k"), None);
        assert_eq!(gate(&askers, Some(""), "ana-k"), None);
    }

    #[test]
    fn askers_match_any_case_and_are_capped_by_others_access() {
        let admitted = gate(&[ana(Access::Full)], Some("narangerelt"), "Ana-K").unwrap();
        assert_eq!(admitted.access(), Access::Supervised);
        assert_eq!(
            admitted,
            Admission::Asker {
                access: Access::Supervised,
                can_ask_for: "Code changes in cors".into()
            }
        );
        let raised = admit(
            &[ana(Access::AutoEdits)],
            Access::Full,
            Some("narangerelt"),
            Channel::Github,
            "ana-k",
        );
        assert_eq!(
            raised.map(|admission| admission.access()),
            Some(Access::AutoEdits)
        );
    }

    #[test]
    fn an_asker_only_counts_on_their_channels() {
        let askers = [Asker {
            channels: vec![],
            ..ana(Access::Supervised)
        }];
        assert_eq!(gate(&askers, Some("narangerelt"), "ana-k"), None);
    }

    #[test]
    fn drafts_are_tidied_and_capped() {
        let draft = AccessDraft {
            open_reads: false,
            people: vec![],
            askers: vec![
                Asker {
                    login: " @ana-k ".into(),
                    channels: vec![],
                    max_access: Access::Full,
                    can_ask_for: "  Code   changes ".into(),
                },
                Asker {
                    login: "tomasz".into(),
                    ..ana(Access::Supervised)
                },
            ],
            github: GithubChannel {
                enabled: true,
                repos: vec![
                    "rs/cors".into(),
                    "https://github.com/pallets/itsdangerous.git".into(),
                    "RS/cors".into(),
                ],
                at_once: 200,
            },
        };
        let tidy = checked(draft, Access::Supervised).unwrap();
        assert_eq!(tidy.askers[0].login, "ana-k");
        assert_eq!(tidy.askers[0].channels, vec![Channel::Github]);
        assert_eq!(tidy.askers[0].max_access, Access::Supervised);
        assert_eq!(tidy.askers[0].can_ask_for, "Code changes");
        assert_eq!(tidy.github.repos, vec!["rs/cors", "pallets/itsdangerous"]);
        assert_eq!(tidy.github.at_once, AT_ONCE_MAX);
        let saved: GithubChannel = serde_json::from_str(r#"{"enabled":true,"repos":[]}"#).unwrap();
        assert_eq!(saved.at_once, 2);
    }

    #[test]
    fn bad_drafts_are_refused() {
        let twice = AccessDraft {
            open_reads: false,
            people: vec![],
            askers: vec![ana(Access::Supervised), ana(Access::Supervised)],
            github: GithubChannel::default(),
        };
        assert!(checked(twice, Access::Supervised).is_err());
        for login in [
            "",
            "a b",
            "ana--k",
            "-ana",
            "x".repeat(40).as_str(),
            "ana_k",
        ] {
            let draft = AccessDraft {
                open_reads: false,
                people: vec![],
                askers: vec![Asker {
                    login: login.into(),
                    ..ana(Access::Supervised)
                }],
                github: GithubChannel::default(),
            };
            assert!(checked(draft, Access::Supervised).is_err(), "{login}");
        }
        for repo in ["cors", "rs/cors/extra", "../x", "https://gitlab.com/a/b"] {
            let draft = AccessDraft {
                open_reads: false,
                people: vec![],
                askers: vec![],
                github: GithubChannel {
                    enabled: true,
                    repos: vec![repo.into()],
                    ..GithubChannel::default()
                },
            };
            assert!(checked(draft, Access::Supervised).is_err(), "{repo}");
        }
    }

    #[test]
    fn lower_picks_the_smaller_level() {
        assert_eq!(lower(Access::Full, Access::Supervised), Access::Supervised);
        assert_eq!(lower(Access::AutoEdits, Access::Auto), Access::AutoEdits);
    }
}
