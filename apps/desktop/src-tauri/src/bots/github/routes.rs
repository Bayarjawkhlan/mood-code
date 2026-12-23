use super::super::access::{self, Admission, Channel};
use super::super::store::Bot;
use super::super::triggers::{Trigger, TriggerWhen};
use crate::agents::Access;
use crate::automation::github::events::{Endpoint, GithubEvent, Happening, same_repo};
use crate::automation::github::filters::{self, Filter, FilterField};

// A bot's branch is the one CI ran on, or the one a pull request goes into.
fn filters_of(event: GithubEvent, branch: Option<&str>, label: Option<&str>) -> Vec<Filter> {
    let field = match event {
        GithubEvent::CiFailed | GithubEvent::CiPassed => FilterField::HeadBranch,
        _ => FilterField::BaseBranch,
    };
    branch
        .map(|branch| Filter::is(field, branch))
        .into_iter()
        .chain(label.map(|label| Filter::is(FilterField::Label, label)))
        .collect()
}

pub fn trigger_matches(when: &TriggerWhen, happening: &Happening, owner: Option<&str>) -> bool {
    match when {
        TriggerWhen::Schedule { .. } => false,
        TriggerWhen::Github {
            event,
            repos,
            branch,
            label,
        } => {
            let filters = filters_of(*event, branch.as_deref(), label.as_deref());
            filters::matches(*event, repos, &filters, happening, owner)
        }
    }
}

fn live_github_triggers(bot: &Bot) -> impl Iterator<Item = &Trigger> {
    bot.triggers
        .iter()
        .filter(|trigger| trigger.enabled && matches!(trigger.when, TriggerWhen::Github { .. }))
}

fn channel_listens(bot: &Bot, repo: &str) -> bool {
    bot.github.enabled && bot.github.repos.iter().any(|known| same_repo(known, repo))
}

pub fn watched_repos(bot: &Bot) -> Vec<String> {
    if bot.paused {
        return Vec::new();
    }
    let mut repos: Vec<String> = Vec::new();
    let channel = bot.github.repos.iter().filter(|_| bot.github.enabled);
    let triggers = live_github_triggers(bot).flat_map(|trigger| match &trigger.when {
        TriggerWhen::Github { repos, .. } => repos.as_slice(),
        TriggerWhen::Schedule { .. } => &[],
    });
    for repo in channel.chain(triggers) {
        if !repos.iter().any(|known| same_repo(known, repo)) {
            repos.push(repo.clone());
        }
    }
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
        bot.access_owner,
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
        .filter(|trigger| trigger_matches(&trigger.when, happening, owner))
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
            let cap = admission
                .as_ref()
                .map_or(bot.access_others_max, Admission::access);
            Route::Fire {
                trigger_id: trigger.id.clone(),
                access: access::lower(trigger.access, cap),
                admission: admission.clone(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::automation::github::events::happenings;
    use crate::automation::github::events::tests::fixture;
    use crate::bots::access::{Asker, GithubChannel};
    use crate::bots::triggers::WorkIn;

    fn trigger(id: &str, event: GithubEvent, branch: Option<&str>, label: Option<&str>) -> Trigger {
        Trigger {
            id: id.into(),
            name: id.into(),
            when: TriggerWhen::Github {
                event,
                repos: vec!["rs/cors".into()],
                branch: branch.map(str::to_string),
                label: label.map(str::to_string),
            },
            prompt: "Look.".into(),
            work_in: WorkIn::Chat,
            access: Access::Auto,
            enabled: true,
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
            },
            face: None,
            look_around: Default::default(),
            notify: Default::default(),
            starter_triggers: vec![],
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
        let on_main = trigger("ci", GithubEvent::CiFailed, Some("main"), None);
        assert!(trigger_matches(&on_main.when, &runs[0], owner));
        assert!(!trigger_matches(&on_main.when, &runs[1], owner));
        let any_branch = trigger("ci", GithubEvent::CiFailed, None, None);
        assert!(trigger_matches(&any_branch.when, &runs[1], owner));
        let events = happenings(
            Endpoint::Events,
            "rs/cors",
            "moss",
            &fixture("issue-events.json"),
        );
        let labeled = trigger("l", GithubEvent::IssueLabeled, None, Some("BOT:moss"));
        let matched: Vec<&str> = events
            .iter()
            .filter(|h| trigger_matches(&labeled.when, h, owner))
            .map(|h| h.key.as_str())
            .collect();
        assert_eq!(matched, vec!["e:38985999901"]);
        let review = trigger("r", GithubEvent::ReviewRequested, None, None);
        let asked: Vec<&str> = events
            .iter()
            .filter(|h| trigger_matches(&review.when, h, owner))
            .map(|h| h.key.as_str())
            .collect();
        assert_eq!(asked, vec!["e:38985999902"]);
        let mut elsewhere = runs[0].clone();
        elsewhere.repo = "rs/other".into();
        assert!(!trigger_matches(&on_main.when, &elsewhere, owner));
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
        let bot = bot(vec![trigger("m", GithubEvent::Mentioned, None, None)]);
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
        let bot = bot(vec![trigger("o", GithubEvent::IssueOpened, None, None)]);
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
                access: Access::Auto,
                admission: Some(Admission::Owner { .. }),
                ..
            }]
        ));
    }

    #[test]
    fn events_without_an_author_run_at_others_access() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let bot = bot(vec![trigger("o", GithubEvent::IssueOpened, None, None)]);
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
            trigger("ci", GithubEvent::CiFailed, Some("main"), None),
            Trigger {
                enabled: false,
                ..trigger("pr", GithubEvent::PullRequestOpened, None, None)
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
        assert!(endpoints(&bot, "rs/other").is_empty());
    }
}
