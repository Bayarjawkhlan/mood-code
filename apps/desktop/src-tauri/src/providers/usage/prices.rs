use std::collections::HashMap;
use std::sync::LazyLock;

use serde::{Deserialize, Serialize};

use super::scan::Tokens;

const PER_MILLION: f64 = 1_000_000.0;

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Rates {
    input: f64,
    output: f64,
    cache_write: f64,
    cache_write_1h: f64,
    cache_read: f64,
}

#[derive(Deserialize, Debug)]
struct Tier {
    tokens: u64,
    #[serde(flatten)]
    rates: Rates,
}

#[derive(Deserialize, Debug)]
pub struct Price {
    #[serde(flatten)]
    base: Rates,
    above: Option<Tier>,
}

#[derive(Deserialize)]
struct Table {
    models: HashMap<String, Price>,
}

static TABLE: LazyLock<HashMap<String, Price>> = LazyLock::new(|| {
    serde_json::from_str::<Table>(include_str!("prices.json"))
        .map(|table| table.models)
        .unwrap_or_default()
});

#[derive(Serialize, Default, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Cost {
    pub input: f64,
    pub cache_write: f64,
    pub cache_read: f64,
    pub output: f64,
    // What the cache reads would have cost as plain input.
    pub savings: f64,
}

impl Cost {
    pub fn total(&self) -> f64 {
        self.input + self.cache_write + self.cache_read + self.output
    }

    pub fn add(&mut self, other: &Cost) {
        self.input += other.input;
        self.cache_write += other.cache_write;
        self.cache_read += other.cache_read;
        self.output += other.output;
        self.savings += other.savings;
    }
}

impl Price {
    // A tier prices the whole request once its prompt (all input kinds) passes the tier's size.
    pub fn cost(&self, tokens: &Tokens) -> Cost {
        let prompt = tokens.input + tokens.cache_write + tokens.cache_read;
        let rates = match &self.above {
            Some(tier) if prompt > tier.tokens => &tier.rates,
            _ => &self.base,
        };
        let at = |count: u64, rate: f64| count as f64 * rate / PER_MILLION;
        let five_minute = tokens.cache_write.saturating_sub(tokens.cache_write_1h);
        Cost {
            input: at(tokens.input, rates.input),
            cache_write: at(five_minute, rates.cache_write)
                + at(tokens.cache_write_1h, rates.cache_write_1h),
            cache_read: at(tokens.cache_read, rates.cache_read),
            output: at(tokens.output, rates.output),
            savings: at(tokens.cache_read, rates.input - rates.cache_read),
        }
    }
}

pub fn price(model: &str) -> Option<&'static Price> {
    TABLE.get(&normalize(model))
}

// Must match `normalize` in scripts/prices/generate.ts, plus the cloud and CLI spellings seen in logs.
pub fn normalize(model: &str) -> String {
    let lower = model.trim().to_lowercase();
    let mut name = lower.rsplit('/').next().unwrap_or_default();
    if let Some(at) = name.find("claude-")
        && at > 0
    {
        name = &name[at..];
    }
    for cut in ['@', '[', ':'] {
        if let Some(end) = name.find(cut) {
            name = &name[..end];
        }
    }
    let name = name.strip_suffix("-v1").unwrap_or(name);
    strip_date(name).to_string()
}

fn strip_date(name: &str) -> &str {
    let is_digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
    if let Some((head, tail)) = name.rsplit_once('-')
        && tail.len() == 8
        && is_digits(tail)
    {
        return head;
    }
    // Checked split: a model name from a log can hold any character, and a byte offset may land inside one.
    if name.len() > 11
        && let Some((head, tail)) = name.split_at_checked(name.len() - 11)
        && let Some(date) = tail.strip_prefix('-')
    {
        let parts: Vec<&str> = date.split('-').collect();
        if parts.len() == 3 && parts[0].len() == 4 && parts.iter().all(|part| is_digits(part)) {
            return head;
        }
    }
    name
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens(
        input: u64,
        cache_write: u64,
        cache_write_1h: u64,
        cache_read: u64,
        output: u64,
    ) -> Tokens {
        Tokens {
            input,
            cache_write,
            cache_write_1h,
            cache_read,
            output,
        }
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn the_bundled_table_parses_and_has_the_current_models() {
        for model in [
            "claude-opus-5-5",
            "claude-sonnet-5-5",
            "claude-haiku-5-5",
            "claude-fable-5-2",
            "claude-fable-5-1",
            "claude-opus-4-8",
            "claude-haiku-4-5",
            "gpt-6-luna",
            "gpt-5.6-luna",
            "gpt-5.1-codex-max",
        ] {
            assert!(price(model).is_some(), "{model} has no price");
        }
    }

    #[test]
    fn normalizes_dates_prefixes_and_suffixes() {
        assert_eq!(normalize("claude-haiku-4-5-20251001"), "claude-haiku-4-5");
        assert_eq!(normalize("Claude-Opus-5-5"), "claude-opus-5-5");
        assert_eq!(
            normalize("anthropic/claude-sonnet-5-5"),
            "claude-sonnet-5-5"
        );
        assert_eq!(
            normalize("us.anthropic.claude-opus-4-8-v1:0"),
            "claude-opus-4-8"
        );
        assert_eq!(normalize("claude-opus-4-5@20251101"), "claude-opus-4-5");
        assert_eq!(normalize("claude-opus-5-5[1m]"), "claude-opus-5-5");
        assert_eq!(normalize("gpt-4o-2024-08-06"), "gpt-4o");
        assert_eq!(normalize("minimax/MiniMax-M3"), "minimax-m3");
        assert_eq!(normalize("gpt-5.6-luna"), "gpt-5.6-luna");
        assert_eq!(
            normalize("модель-с-длинным-именем"),
            "модель-с-длинным-именем"
        );
    }

    #[test]
    fn prices_each_token_kind_per_million() {
        let opus = price("claude-opus-5-5").expect("opus price");
        let cost = opus.cost(&tokens(1_000_000, 2_000_000, 500_000, 10_000_000, 100_000));
        assert!(close(cost.input, 4.0));
        // 1.5M five-minute writes at $5 and 0.5M one-hour writes at $8.
        assert!(close(cost.cache_write, 7.5 + 4.0));
        assert!(close(cost.cache_read, 2.0));
        assert!(close(cost.output, 2.0));
        assert!(close(cost.total(), 19.5));
        assert!(close(cost.savings, 10.0 * (4.0 - 0.2)));
    }

    #[test]
    fn a_long_prompt_moves_the_whole_request_to_the_higher_tier() {
        let haiku = price("claude-haiku-5-5").expect("haiku price");
        let short = haiku.cost(&tokens(100_000, 0, 0, 0, 1_000_000));
        assert!(close(short.input, 0.01));
        assert!(close(short.output, 0.5));
        let long = haiku.cost(&tokens(60_000, 0, 0, 40_001, 1_000_000));
        assert!(close(long.input, 0.03));
        assert!(close(long.output, 2.5));
    }

    #[test]
    fn an_unknown_model_has_no_price() {
        assert!(price("big-pickle").is_none());
        assert!(price("").is_none());
    }
}
