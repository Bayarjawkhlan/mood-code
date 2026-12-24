use super::super::access::{self, Admission, Channel};
use super::super::store::Bot;
use super::super::triggers::{Trigger, TriggerWhen};
use crate::agents::Access;
use crate::automation::github::events::{Endpoint, GithubEvent, Happening, same_repo};
use crate::automation::github::filters;

fn trigger_matches(trigger: &Trigger, happening: &Happening, owner: Option<&str>) -> bool {
    match &trigger.when {
        TriggerWhen::Github {
            event,
            repos,
            filters,
        } => {
            happening.at >= trigger.anchor_at
                && filters::matches(*event, repos, filters, happening, owner)
        }
        _ => false,
    }
}

pub fn needs_pull(bot: &Bot, happening: &Happening) -> bool {
    live_github_triggers(bot).any(|trigger| {
        matches!(&trigger.when, TriggerWhen::Github { event, filters, .. }
            if *event == happening.event && filters::needs_pull(filters, happening))
    })
}

fn live_github_triggers(bot: &Bot) -> impl Iterator<Item = &Trigger> {
    bot.triggers
        .iter()
        .filter(|trigger| trigger.is_live() && trigger.is_github())
}

fn channel_listens(bot: &Bot, repo: &str) -> bool {
    bot.github.enabled && bot.github.repos.iter().any(|known| same_repo(known, repo))
}

fn add_repos<'a>(repos: &mut Vec<String>, more: impl Iterator<Item = &'a String>) {
    for repo in more {
        if !repos.iter().any(|known| same_repo(known, repo)) {
            repos.push(repo.clone());
        }
    }
}

fn trigger_repos(bot: &Bot) -> impl Iterator<Item = &String> {
    live_github_triggers(bot).flat_map(|trigger| match &trigger.when {
        TriggerWhen::Github { repos, .. } => repos.as_slice(),
        _ => &[],
    })
}

pub fn watched_repos(bot: &Bot) -> Vec<String> {
    let mut repos = Vec::new();
    if !bot.paused {
        add_repos(
            &mut repos,
            bot.github.repos.iter().filter(|_| bot.github.enabled),
        );
        add_repos(&mut repos, trigger_repos(bot));
    }
    repos
}

// A paused bot or channel keeps its place, so resuming catches up instead of starting from now.
pub fn known_repos(bot: &Bot) -> Vec<String> {
    let mut repos = Vec::new();
    add_repos(&mut repos, bot.github.repos.iter());
    add_repos(&mut repos, trigger_repos(bot));
    repos
}

pub fn endpoints(bot: &Bot, repo: &str) -> Vec<Endpoint> {
    let mut wanted: Vec<Endpoint> = Vec::new();
    if channel_listens(bot, repo) {
        wanted.extend([
            Endpoint::Comments,
            Endpoint::ReviewComments,
            Endpoint::Issues,
        ]);
    }
    for trigger in live_github_triggers(bot) {
        let TriggerWhen::Github { event, repos, .. } = &trigger.when else {
            continue;
        };
        if !repos.iter().any(|known| same_repo(known, repo)) {
            continue;
        }
        wanted.extend(event.endpoints());
    }
    wanted.sort();
    wanted.dedup();
    wanted
}
#[derive(Clone, Debug, PartialEq)]
pub enum Route {
    Request {
        admission: Admission,
    },
    Fire {
        trigger_id: String,
        admission: Option<Admission>,
        access: Access,
    },
    Dropped,
}

fn admit(bot: &Bot, owner: Option<&str>, author: &str) -> Option<Admission> {
    access::admit(
        &bot.askers,
        bot.access_others_max,
        owner,
        Channel::Github,
        author,
    )
}

// Where one happening goes. A mention reaches the bot only through Who can ask; other events are information, and
// one caused by someone not on the list runs at most at the bot's access for others.
pub fn route(bot: &Bot, owner: Option<&str>, happening: &Happening) -> Vec<Route> {
    let fires: Vec<&Trigger> = live_github_triggers(bot)
        .filter(|trigger| trigger_matches(trigger, happening, owner))
        .collect();
    let admission = happening
        .author
        .as_deref()
        .and_then(|author| admit(bot, owner, author));
    if happening.event == GithubEvent::Mentioned {
        if happening.author.is_none()
            || (fires.is_empty() && !channel_listens(bot, &happening.repo))
        {
            return Vec::new();
        }
        let Some(admission) = admission else {
            return vec![Route::Dropped];
        };
        if fires.is_empty() {
            return vec![Route::Request { admission }];
        }
        return fires
            .into_iter()
            .map(|trigger| Route::Fire {
                trigger_id: trigger.id.clone(),
                access: access::lower(trigger.access, admission.access()),
                admission: Some(admission.clone()),
            })
            .collect();
    }
    fires
        .into_iter()
        .map(|trigger| {
            let (admission, access) = standing(bot, trigger, owner, happening);
            Route::Fire {
                trigger_id: trigger.id.clone(),
                admission,
                access,
            }
        })
        .collect()
}

// Who caused the event, as the bot knows them, and the most its trigger may run with for them.
pub fn standing(
    bot: &Bot,
    trigger: &Trigger,
    owner: Option<&str>,
    happening: &Happening,
) -> (Option<Admission>, Access) {
    let is_owner = |login: &Option<String>| {
        login
            .as_deref()
            .zip(owner)
            .is_some_and(|(login, owner)| login.eq_ignore_ascii_case(owner))
    };
    // A pull request of someone else that the owner only touched still brings that person's code and words.
    if happening.event.is_plain() && is_owner(&happening.author) && is_owner(&happening.creator) {
        return (Some(Admission::OwnEvent), trigger.access);
    }
    let admission = happening
        .author
        .as_deref()
        .and_then(|author| admit(bot, owner, author));
    let cap = match &admission {
        Some(Admission::Asker { access, .. }) => *access,
        Some(Admission::OwnerAccount | Admission::OwnEvent) | None => bot.access_others_max,
    };
    (admission, access::lower(trigger.access, cap))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::automation::github::events::happenings;
    use crate::automation::github::events::tests::fixture;
    use crate::automation::github::filters::{Filter, FilterField};
    use crate::bots::access::{Asker, GithubChannel};
    use crate::bots::triggers::{Overlap, Proposal, WorkIn};

    fn trigger(id: &str, event: GithubEvent, filters: Vec<Filter>) -> Trigger {
        Trigger {
            id: id.into(),
            name: id.into(),
            when: TriggerWhen::Github {
                event,
                repos: vec!["rs/cors".into()],
                filters,
            },
            prompt: "Look.".into(),
            work_in: WorkIn::Chat,
            access: Access::Auto,
            enabled: true,
            overlap: Overlap::Wait,
            retries: 0,
            proposal: None,
            pull_requests_in: None,
            anchor_at: 0,
            created_at: 0,
        }
    }

    fn bot(triggers: Vec<Trigger>) -> Bot {
        Bot {
            id: "b1".into(),
            handle: "moss".into(),
            name: "Moss".into(),
            instance_id: "claude:default".into(),
            model: None,
            home_folder: "/h/moss".into(),
            projects: vec![],
            access_owner: Access::Auto,
            access_others_max: Access::Supervised,
            paused: false,
            created_at: 0,
            triggers,
            askers: vec![Asker {
                login: "ana-k".into(),
                channels: vec![Channel::Github],
                max_access: Access::AutoEdits,
                can_ask_for: "Code changes in cors".into(),
            }],
            github: GithubChannel {
                enabled: true,
                repos: vec!["rs/cors".into()],
                ..GithubChannel::default()
            },
            face: None,
            look_around: Default::default(),
            notify: Default::default(),
            starter_triggers: vec![],
            open_reads: false,
            people: vec![],
            commits_work: true,
            kept_triggers: vec![],
        }
    }

    #[test]
    fn events_match_their_triggers() {
        let owner = Some("narangerelt");
        let runs = happenings(
            Endpoint::FailedRuns,
            "rs/cors",
            "moss",
            &fixture("actions-runs.json"),
        );
        let on_main = trigger(
            "ci",
            GithubEvent::CiFailed,
            vec![Filter::is(FilterField::HeadBranch, "main")],
        );
        assert!(trigger_matches(&on_main, &runs[0], owner));
        assert!(!trigger_matches(&on_main, &runs[1], owner));
        let any_branch = trigger("ci", GithubEvent::CiFailed, vec![]);
        assert!(trigger_matches(&any_branch, &runs[1], owner));
        let events = happenings(
            Endpoint::Events,
            "rs/cors",
            "moss",
            &fixture("issue-events.json"),
        );
        let labeled = trigger(
            "l",
            GithubEvent::IssueLabeled,
            vec![Filter::is(FilterField::Label, "BOT:moss")],
        );
        let matched: Vec<&str> = events
            .iter()
            .filter(|h| trigger_matches(&labeled, h, owner))
            .map(|h| h.key.as_str())
            .collect();
        assert_eq!(matched, vec!["e:38985999901"]);
        let review = trigger("r", GithubEvent::ReviewRequested, vec![]);
        let asked: Vec<&str> = events
            .iter()
            .filter(|h| trigger_matches(&review, h, owner))
            .map(|h| h.key.as_str())
            .collect();
        assert_eq!(asked, vec!["e:38985999902"]);
        let mut elsewhere = runs[0].clone();
        elsewhere.repo = "rs/other".into();
        assert!(!trigger_matches(&on_main, &elsewhere, owner));
    }

    #[test]
    fn an_unknown_author_never_reaches_the_agent() {
        let comments = happenings(
            Endpoint::Comments,
            "rs/cors",
            "moss",
            &fixture("issue-comments.json"),
        );
        let bot = bot(vec![]);
        let owner = Some("narangerelt");
        assert_eq!(
            route(&bot, owner, &comments[0]),
            vec![Route::Request {
                admission: Admission::Asker {
                    access: Access::Supervised,
                    can_ask_for: "Code changes in cors".into()
                }
            }]
        );
        assert_eq!(route(&bot, owner, &comments[1]), vec![Route::Dropped]);
        assert_eq!(route(&bot, owner, &comments[2]), vec![Route::Dropped]);
        assert_eq!(route(&bot, None, &comments[0]), vec![Route::Dropped]);
        let quiet = Bot {
            github: GithubChannel {
                enabled: false,
                repos: vec!["rs/cors".into()],
                ..GithubChannel::default()
            },
            ..bot.clone()
        };
        assert!(route(&quiet, owner, &comments[0]).is_empty());
    }

    #[test]
    fn a_mention_trigger_takes_the_mention_at_the_lower_access() {
        let comments = happenings(
            Endpoint::Comments,
            "rs/cors",
            "moss",
            &fixture("issue-comments.json"),
        );
        let bot = bot(vec![trigger("m", GithubEvent::Mentioned, vec![])]);
        let routes = route(&bot, Some("narangerelt"), &comments[0]);
        assert!(matches!(
            routes.as_slice(),
            [Route::Fire { trigger_id, access: Access::Supervised, admission: Some(_) }] if trigger_id == "m"
        ));
        assert_eq!(
            route(&bot, Some("narangerelt"), &comments[1]),
            vec![Route::Dropped]
        );
    }

    #[test]
    fn events_from_people_off_the_list_run_at_others_access() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let bot = bot(vec![trigger("o", GithubEvent::IssueOpened, vec![])]);
        let routes = route(&bot, Some("narangerelt"), &issues[0]);
        assert!(matches!(
            routes.as_slice(),
            [Route::Fire {
                access: Access::Supervised,
                admission: None,
                ..
            }]
        ));
        let mut by_owner = issues[0].clone();
        by_owner.author = Some("narangerelt".into());
        assert!(matches!(
            route(&bot, Some("narangerelt"), &by_owner).as_slice(),
            [Route::Fire {
                access: Access::Supervised,
                admission: Some(Admission::OwnerAccount),
                ..
            }]
        ));
    }

    #[test]
    fn what_the_owner_did_runs_with_the_triggers_access_but_what_they_wrote_does_not() {
        let owner = Some("narangerelt");
        let by = |file: &str, endpoint, login: &str| {
            let mut happening = happenings(endpoint, "rs/cors", "moss", &fixture(file))[0].clone();
            happening.author = Some(login.into());
            happening.creator = Some(login.into());
            happening
        };
        let access = |event, happening: &Happening| {
            let trigger = trigger("t", event, vec![]);
            standing(&bot(vec![]), &trigger, owner, happening)
        };
        let run = by("actions-runs.json", Endpoint::FailedRuns, "Narangerelt");
        assert_eq!(
            access(GithubEvent::CiFailed, &run),
            (Some(Admission::OwnEvent), Access::Auto)
        );
        let comment = by("issue-comments.json", Endpoint::Comments, "narangerelt");
        assert_eq!(
            access(GithubEvent::Mentioned, &comment),
            (Some(Admission::OwnerAccount), Access::Supervised)
        );
        for login in ["ana-k", "tomasz"] {
            let theirs = by("actions-runs.json", Endpoint::FailedRuns, login);
            assert_eq!(access(GithubEvent::CiFailed, &theirs).1, Access::Supervised);
        }
        let touched = Happening {
            creator: Some("tomasz".into()),
            ..run.clone()
        };
        assert_eq!(
            access(GithubEvent::CiFailed, &touched).1,
            Access::Supervised
        );
        assert_eq!(
            standing(
                &bot(vec![]),
                &trigger("t", GithubEvent::CiFailed, vec![]),
                None,
                &run
            )
            .1,
            Access::Supervised
        );
    }

    #[test]
    fn events_without_an_author_run_at_others_access() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let bot = bot(vec![trigger("o", GithubEvent::IssueOpened, vec![])]);
        let mut anonymous = issues[0].clone();
        anonymous.author = None;
        assert!(matches!(
            route(&bot, Some("narangerelt"), &anonymous).as_slice(),
            [Route::Fire {
                access: Access::Supervised,
                admission: None,
                ..
            }]
        ));
    }

    #[test]
    fn a_paused_bot_watches_nothing_and_endpoints_follow_the_triggers() {
        let bot = bot(vec![
            trigger(
                "ci",
                GithubEvent::CiFailed,
                vec![Filter::is(FilterField::HeadBranch, "main")],
            ),
            Trigger {
                enabled: false,
                ..trigger("pr", GithubEvent::PullRequestOpened, vec![])
            },
        ]);
        assert_eq!(watched_repos(&bot), vec!["rs/cors"]);
        assert_eq!(
            endpoints(&bot, "RS/cors"),
            vec![
                Endpoint::Comments,
                Endpoint::ReviewComments,
                Endpoint::Issues,
                Endpoint::FailedRuns
            ]
        );
        let paused = Bot {
            paused: true,
            ..bot.clone()
        };
        assert!(watched_repos(&paused).is_empty());
        assert_eq!(known_repos(&paused), vec!["rs/cors"]);
        let quiet = Bot {
            github: GithubChannel {
                enabled: false,
                repos: vec!["rs/quiet".into()],
                ..GithubChannel::default()
            },
            triggers: vec![],
            ..bot.clone()
        };
        assert!(watched_repos(&quiet).is_empty());
        assert_eq!(known_repos(&quiet), vec!["rs/quiet"]);
        assert!(endpoints(&bot, "rs/other").is_empty());
    }

    #[test]
    fn a_trigger_that_waits_for_the_owner_or_was_set_later_never_fires() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let opened = trigger("o", GithubEvent::IssueOpened, vec![]);
        let waiting = Trigger {
            proposal: Some(Proposal {
                by: "ana-k".into(),
                cap: Access::Supervised,
            }),
            ..opened.clone()
        };
        let later = Trigger {
            anchor_at: issues[0].at + 1,
            ..opened.clone()
        };
        let owner = Some("narangerelt");
        assert_eq!(route(&bot(vec![opened]), owner, &issues[0]).len(), 1);
        assert!(route(&bot(vec![waiting, later]), owner, &issues[0]).is_empty());
    }
}
