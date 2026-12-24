use chrono::{DateTime, Datelike, Months, NaiveDate, NaiveTime, TimeDelta, TimeZone};
use croner::Cron;
use croner::parser::{CronParser, Seconds, Year};
use serde::{Deserialize, Deserializer, Serialize};

use crate::error::{AppError, AppResult};

pub const MIN_EVERY_MINUTES: u32 = 5;
pub const MAX_EVERY_MINUTES: u32 = 24 * 60;
const MINUTE_MS: i64 = 60_000;
// Longer than any daylight saving gap.
const MAX_GAP_MINUTES: i64 = 180;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Repeat {
    Manual,
    Minutes {
        every: u32,
    },
    Hourly {
        minute: u8,
    },
    Daily {
        hour: u8,
        minute: u8,
    },
    Weekdays {
        hour: u8,
        minute: u8,
    },
    Weekly {
        // Saved before several days were possible as one `weekday`.
        #[serde(alias = "weekday", deserialize_with = "one_or_many")]
        weekdays: Vec<u8>,
        hour: u8,
        minute: u8,
    },
    // A day the month does not have runs on its last day.
    Monthly {
        day: u8,
        hour: u8,
        minute: u8,
    },
    Custom {
        cron: String,
    },
}

fn one_or_many<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<u8>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Days {
        One(u8),
        Many(Vec<u8>),
    }
    Ok(match Days::deserialize(deserializer)? {
        Days::One(day) => vec![day],
        Days::Many(days) => days,
    })
}

#[derive(Clone, Debug)]
pub enum Timing {
    Cron(Box<Cron>),
    Every { ms: i64 },
    Monthly { day: u8, at: NaiveTime },
    Once { at: i64 },
}

fn cron_of(pattern: &str) -> AppResult<Timing> {
    CronParser::builder()
        .seconds(Seconds::Disallowed)
        .year(Year::Disallowed)
        .build()
        .parse(pattern)
        .map(|cron| Timing::Cron(Box::new(cron)))
        .map_err(|error| AppError::msg(format!("Not a valid 5-field cron pattern: {error}")))
}

fn clock(hour: u8, minute: u8) -> AppResult<NaiveTime> {
    NaiveTime::from_hms_opt(hour.into(), minute.into(), 0)
        .ok_or_else(|| AppError::msg("The time must be between 0:00 and 23:59"))
}

impl Repeat {
    pub fn timing(&self) -> AppResult<Option<Timing>> {
        Ok(Some(match self {
            Self::Manual => return Ok(None),
            Self::Minutes { every } => {
                if !(MIN_EVERY_MINUTES..=MAX_EVERY_MINUTES).contains(every) {
                    return Err(AppError::msg(format!(
                        "The interval must be between {MIN_EVERY_MINUTES} minutes and a day"
                    )));
                }
                Timing::Every {
                    ms: i64::from(*every) * MINUTE_MS,
                }
            }
            Self::Hourly { minute } => cron_of(&format!("{minute} * * * *"))?,
            Self::Daily { hour, minute } => cron_of(&format!("{minute} {hour} * * *"))?,
            Self::Weekdays { hour, minute } => cron_of(&format!("{minute} {hour} * * 1-5"))?,
            Self::Weekly {
                weekdays,
                hour,
                minute,
            } => {
                if weekdays.is_empty() || weekdays.iter().any(|day| *day > 6) {
                    return Err(AppError::msg("Pick at least one day of the week"));
                }
                let days = weekdays
                    .iter()
                    .map(u8::to_string)
                    .collect::<Vec<_>>()
                    .join(",");
                cron_of(&format!("{minute} {hour} * * {days}"))?
            }
            Self::Monthly { day, hour, minute } => {
                if !(1..=31).contains(day) {
                    return Err(AppError::msg("The day of the month must be from 1 to 31"));
                }
                Timing::Monthly {
                    day: *day,
                    at: clock(*hour, *minute)?,
                }
            }
            Self::Custom { cron } => cron_of(cron.trim())?,
        }))
    }
}

fn millis_to<Tz: TimeZone>(zone: &Tz, millis: i64) -> Option<DateTime<Tz>> {
    zone.timestamp_millis_opt(millis).single()
}

// A clock time the spring change skips moves to the first minute after the gap; a repeated one is its first pass.
fn monthly_at<Tz: TimeZone>(zone: &Tz, month: NaiveDate, day: u8, at: NaiveTime) -> Option<i64> {
    let first = month.with_day(1)?;
    let last = first.checked_add_months(Months::new(1))?.pred_opt()?.day();
    let wanted = first.with_day(u32::from(day).min(last))?.and_time(at);
    (0..=MAX_GAP_MINUTES)
        .find_map(|shift| {
            zone.from_local_datetime(&(wanted + TimeDelta::minutes(shift)))
                .earliest()
        })
        .map(|found| found.timestamp_millis())
}

impl Timing {
    // Strictly after `after`.
    pub fn next_after<Tz: TimeZone>(&self, after: &DateTime<Tz>) -> Option<i64> {
        let from = after.timestamp_millis();
        match self {
            Self::Cron(cron) => cron
                .find_next_occurrence(after, false)
                .ok()
                .map(|at| at.timestamp_millis()),
            Self::Every { ms } => Some((from.div_euclid(*ms) + 1) * ms),
            Self::Monthly { day, at } => {
                let zone = after.timezone();
                let month = after.date_naive();
                (0..3).find_map(|ahead| {
                    let month = month.with_day(1)?.checked_add_months(Months::new(ahead))?;
                    monthly_at(&zone, month, *day, *at).filter(|found| *found > from)
                })
            }
            Self::Once { at } => Some(*at).filter(|at| *at > from),
        }
    }

    pub fn latest_until<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<i64> {
        let until = now.timestamp_millis();
        match self {
            Self::Cron(cron) => cron
                .find_previous_occurrence(now, true)
                .ok()
                .map(|at| at.timestamp_millis()),
            Self::Every { ms } => Some(until.div_euclid(*ms) * ms),
            Self::Monthly { day, at } => {
                let zone = now.timezone();
                let month = now.date_naive();
                (0..3).find_map(|back| {
                    let month = month.with_day(1)?.checked_sub_months(Months::new(back))?;
                    monthly_at(&zone, month, *day, *at).filter(|found| *found <= until)
                })
            }
            Self::Once { at } => Some(*at).filter(|at| *at <= until),
        }
    }

    pub fn upcoming<Tz: TimeZone>(&self, after: &DateTime<Tz>, count: usize) -> Vec<i64> {
        let zone = after.timezone();
        let mut from = after.clone();
        let mut times = Vec::new();
        while times.len() < count {
            let Some(at) = self.next_after(&from) else {
                break;
            };
            times.push(at);
            match millis_to(&zone, at) {
                Some(next) => from = next,
                None => break,
            }
        }
        times
    }
}

#[cfg(test)]
pub mod tests {
    use chrono::Utc;
    use chrono_tz::America::New_York;
    use chrono_tz::Tz;

    use super::*;

    pub fn local(y: i32, mo: u32, d: u32, h: u32, mi: u32) -> DateTime<Tz> {
        let naive = NaiveDate::from_ymd_opt(y, mo, d)
            .unwrap()
            .and_hms_opt(h, mi, 0)
            .unwrap();
        New_York.from_local_datetime(&naive).earliest().unwrap()
    }

    fn at(ms: i64) -> DateTime<Tz> {
        New_York.timestamp_millis_opt(ms).unwrap()
    }

    fn next(repeat: Repeat, after: DateTime<Tz>) -> DateTime<Tz> {
        at(repeat
            .timing()
            .unwrap()
            .unwrap()
            .next_after(&after)
            .unwrap())
    }

    fn walls(repeat: Repeat, after: DateTime<Tz>, count: usize) -> Vec<String> {
        repeat
            .timing()
            .unwrap()
            .unwrap()
            .upcoming(&after, count)
            .into_iter()
            .map(|ms| wall(&at(ms)))
            .collect()
    }

    fn wall(at: &DateTime<Tz>) -> String {
        at.format("%a %Y-%m-%d %H:%M %Z").to_string()
    }

    const DAILY_8: Repeat = Repeat::Daily { hour: 8, minute: 0 };

    #[test]
    fn hourly_runs_at_the_minute_of_the_next_hour() {
        let at = next(Repeat::Hourly { minute: 15 }, local(2026, 6, 10, 10, 20));
        assert_eq!(wall(&at), "Wed 2026-06-10 11:15 EDT");
    }

    #[test]
    fn daily_keeps_the_local_time_across_dst_changes() {
        let spring = next(DAILY_8, local(2026, 3, 7, 9, 0));
        assert_eq!(wall(&spring), "Sun 2026-03-08 08:00 EDT");
        assert_eq!(
            spring.with_timezone(&Utc).format("%H:%M").to_string(),
            "12:00"
        );
        let fall = next(DAILY_8, local(2026, 10, 31, 9, 0));
        assert_eq!(wall(&fall), "Sun 2026-11-01 08:00 EST");
        assert_eq!(
            fall.with_timezone(&Utc).format("%H:%M").to_string(),
            "13:00"
        );
    }

    #[test]
    fn daily_in_the_spring_gap_runs_once_right_after_it() {
        let repeat = Repeat::Daily {
            hour: 2,
            minute: 30,
        };
        assert_eq!(
            walls(repeat, local(2026, 3, 7, 3, 0), 3),
            [
                "Sun 2026-03-08 03:00 EDT",
                "Mon 2026-03-09 02:30 EDT",
                "Tue 2026-03-10 02:30 EDT"
            ]
        );
    }

    #[test]
    fn daily_in_the_repeated_fall_hour_runs_once() {
        let repeat = Repeat::Daily {
            hour: 1,
            minute: 30,
        };
        assert_eq!(
            walls(repeat, local(2026, 11, 1, 0, 0), 2),
            ["Sun 2026-11-01 01:30 EDT", "Mon 2026-11-02 01:30 EST"]
        );
    }

    #[test]
    fn weekdays_skip_the_weekend() {
        let at = next(
            Repeat::Weekdays { hour: 9, minute: 0 },
            local(2026, 6, 12, 10, 0),
        );
        assert_eq!(wall(&at), "Mon 2026-06-15 09:00 EDT");
    }

    #[test]
    fn weekly_runs_on_each_chosen_day() {
        let repeat = Repeat::Weekly {
            weekdays: vec![0, 3],
            hour: 18,
            minute: 5,
        };
        assert_eq!(
            walls(repeat, local(2026, 6, 10, 19, 0), 3),
            [
                "Sun 2026-06-14 18:05 EDT",
                "Wed 2026-06-17 18:05 EDT",
                "Sun 2026-06-21 18:05 EDT"
            ]
        );
        let none = Repeat::Weekly {
            weekdays: vec![],
            hour: 1,
            minute: 0,
        };
        assert!(none.timing().is_err());
    }

    #[test]
    fn monthly_on_the_31st_uses_the_last_day_of_shorter_months() {
        let repeat = Repeat::Monthly {
            day: 31,
            hour: 9,
            minute: 0,
        };
        assert_eq!(
            walls(repeat.clone(), local(2027, 1, 31, 8, 0), 5),
            [
                "Sun 2027-01-31 09:00 EST",
                "Sun 2027-02-28 09:00 EST",
                "Wed 2027-03-31 09:00 EDT",
                "Fri 2027-04-30 09:00 EDT",
                "Mon 2027-05-31 09:00 EDT"
            ]
        );
        assert_eq!(
            walls(repeat.clone(), local(2028, 1, 31, 9, 0), 1),
            ["Tue 2028-02-29 09:00 EST"]
        );
        let timing = repeat.timing().unwrap().unwrap();
        let latest = timing.latest_until(&local(2027, 3, 1, 0, 0)).unwrap();
        assert_eq!(wall(&at(latest)), "Sun 2027-02-28 09:00 EST");
        let same = timing.latest_until(&local(2027, 2, 28, 9, 0)).unwrap();
        assert_eq!(wall(&at(same)), "Sun 2027-02-28 09:00 EST");
    }

    #[test]
    fn monthly_moves_out_of_the_spring_gap() {
        let repeat = Repeat::Monthly {
            day: 8,
            hour: 2,
            minute: 30,
        };
        assert_eq!(
            walls(repeat, local(2026, 3, 1, 0, 0), 2),
            ["Sun 2026-03-08 03:00 EDT", "Wed 2026-04-08 02:30 EDT"]
        );
    }

    #[test]
    fn every_n_minutes_keeps_its_spacing_through_a_dst_change() {
        let repeat = Repeat::Minutes { every: 20 };
        assert_eq!(
            walls(repeat.clone(), local(2026, 3, 8, 1, 30), 3),
            [
                "Sun 2026-03-08 01:40 EST",
                "Sun 2026-03-08 03:00 EDT",
                "Sun 2026-03-08 03:20 EDT"
            ]
        );
        let odd = Repeat::Minutes { every: 45 }.timing().unwrap().unwrap();
        let times = odd.upcoming(&local(2026, 10, 31, 22, 0), 12);
        assert!(
            times
                .windows(2)
                .all(|pair| pair[1] - pair[0] == 45 * MINUTE_MS)
        );
        assert_eq!(odd.latest_until(&at(times[0])), Some(times[0]));
        for every in [0, 4, 24 * 60 + 1] {
            assert!(Repeat::Minutes { every }.timing().is_err());
        }
    }

    #[test]
    fn hourly_runs_in_both_passes_of_the_repeated_hour_and_skips_the_gap() {
        assert_eq!(
            walls(Repeat::Hourly { minute: 15 }, local(2026, 11, 1, 0, 30), 4),
            [
                "Sun 2026-11-01 01:15 EDT",
                "Sun 2026-11-01 01:15 EST",
                "Sun 2026-11-01 02:15 EST",
                "Sun 2026-11-01 03:15 EST"
            ]
        );
        assert_eq!(
            walls(Repeat::Hourly { minute: 15 }, local(2026, 3, 8, 0, 30), 3),
            [
                "Sun 2026-03-08 01:15 EST",
                "Sun 2026-03-08 03:15 EDT",
                "Sun 2026-03-08 04:15 EDT"
            ]
        );
    }

    // The scheduler shows the next time but fires on the latest one, so a difference would lose or repeat a run.
    #[test]
    fn the_latest_time_is_the_last_of_the_next_ones_on_both_change_days() {
        let repeats = [
            Repeat::Hourly { minute: 15 },
            Repeat::Minutes { every: 45 },
            Repeat::Daily {
                hour: 1,
                minute: 30,
            },
            Repeat::Daily {
                hour: 2,
                minute: 30,
            },
            Repeat::Weekly {
                weekdays: vec![0],
                hour: 2,
                minute: 30,
            },
            Repeat::Monthly {
                day: 8,
                hour: 2,
                minute: 30,
            },
            Repeat::Monthly {
                day: 1,
                hour: 1,
                minute: 30,
            },
            Repeat::Custom {
                cron: "*/20 1-3 * * *".into(),
            },
        ];
        for start in [local(2026, 3, 7, 0, 7), local(2026, 10, 31, 0, 7)] {
            for repeat in &repeats {
                let timing = repeat.timing().unwrap().unwrap();
                let times = timing.upcoming(&start, 200);
                for step in 0..(3 * 24 * 12) {
                    let now = at(start.timestamp_millis() + step * 5 * MINUTE_MS);
                    let Some(due) = times.iter().rfind(|time| **time <= now.timestamp_millis())
                    else {
                        continue;
                    };
                    let latest = timing.latest_until(&now).unwrap();
                    assert_eq!(
                        wall(&at(latest)),
                        wall(&at(*due)),
                        "{repeat:?} at {}",
                        wall(&now)
                    );
                }
            }
        }
    }

    #[test]
    fn once_is_due_until_it_has_passed() {
        let once = Timing::Once { at: 1_000 };
        let when = |ms| Utc.timestamp_millis_opt(ms).unwrap();
        assert_eq!(once.next_after(&when(999)), Some(1_000));
        assert_eq!(once.next_after(&when(1_000)), None);
        assert_eq!(once.latest_until(&when(999)), None);
        assert_eq!(once.latest_until(&when(1_000)), Some(1_000));
        assert_eq!(once.upcoming(&when(0), 3), [1_000]);
    }

    #[test]
    fn custom_cron_and_preview() {
        let repeat = Repeat::Custom {
            cron: " */20 9-10 * * 1-5 ".into(),
        };
        assert_eq!(
            walls(repeat, local(2026, 6, 12, 10, 30), 3),
            [
                "Fri 2026-06-12 10:40 EDT",
                "Mon 2026-06-15 09:00 EDT",
                "Mon 2026-06-15 09:20 EDT"
            ]
        );
    }

    #[test]
    fn invalid_patterns_are_rejected_and_manual_has_none() {
        for cron in ["", "* * * *", "0 0 * * * *", "61 * * * *", "nonsense"] {
            assert!(
                Repeat::Custom { cron: cron.into() }.timing().is_err(),
                "{cron:?}"
            );
        }
        assert!(Repeat::Hourly { minute: 60 }.timing().is_err());
        assert!(Repeat::Manual.timing().unwrap().is_none());
    }

    #[test]
    fn repeat_reads_the_wire_format_and_the_old_single_weekday() {
        let weekly = Repeat::Weekly {
            weekdays: vec![1],
            hour: 7,
            minute: 30,
        };
        for text in [
            r#"{"type":"weekly","weekday":1,"hour":7,"minute":30}"#,
            r#"{"type":"weekly","weekdays":[1],"hour":7,"minute":30}"#,
        ] {
            assert_eq!(serde_json::from_str::<Repeat>(text).unwrap(), weekly);
        }
        assert_eq!(
            serde_json::to_value(&weekly).unwrap(),
            serde_json::json!({ "type": "weekly", "weekdays": [1], "hour": 7, "minute": 30 })
        );
    }
}
