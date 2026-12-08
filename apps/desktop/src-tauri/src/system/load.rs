#[cfg(target_os = "macos")]
use std::process::Command;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Load {
    pub cpus: u32,
    pub load: Option<f64>,
    pub free_memory: Option<u64>,
    pub total_memory: Option<u64>,
}

#[cfg(not(unix))]
fn load_average() -> Option<f64> {
    None
}

#[cfg(unix)]
fn load_average() -> Option<f64> {
    let mut samples = [0f64; 3];
    // SAFETY: getloadavg writes at most `nelem` doubles into the buffer it is given.
    let read = unsafe { libc::getloadavg(samples.as_mut_ptr(), 1) };
    (read >= 1).then_some(samples[0])
}

#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "read on macOS; tested everywhere")
)]
// `vm_stat` pages that macOS hands out without swapping: free, inactive, speculative and purgeable.
pub fn parse_vm_stat(text: &str) -> Option<u64> {
    let page = text
        .lines()
        .next()?
        .split("page size of ")
        .nth(1)?
        .split_whitespace()
        .next()?
        .parse::<u64>()
        .ok()?;
    let pages = |label: &str| {
        text.lines()
            .find(|line| line.starts_with(label))
            .and_then(|line| line.rsplit(':').next())
            .and_then(|value| value.trim().trim_end_matches('.').parse::<u64>().ok())
            .unwrap_or(0)
    };
    let free = pages("Pages free")
        + pages("Pages inactive")
        + pages("Pages speculative")
        + pages("Pages purgeable");
    Some(free * page)
}

#[cfg_attr(
    target_os = "macos",
    allow(dead_code, reason = "read on Linux; tested everywhere")
)]
pub fn parse_meminfo(text: &str) -> (Option<u64>, Option<u64>) {
    let kib = |label: &str| {
        text.lines()
            .find(|line| line.starts_with(label))
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|value| value.parse::<u64>().ok())
            .map(|value| value * 1024)
    };
    (kib("MemAvailable:"), kib("MemTotal:"))
}

#[cfg(target_os = "macos")]
fn memory() -> (Option<u64>, Option<u64>) {
    let free = Command::new("vm_stat")
        .output()
        .ok()
        .and_then(|output| parse_vm_stat(&String::from_utf8_lossy(&output.stdout)));
    let total = Command::new("sysctl")
        .args(["-n", "hw.memsize"])
        .output()
        .ok()
        .and_then(|output| String::from_utf8_lossy(&output.stdout).trim().parse().ok());
    (free, total)
}

#[cfg(not(target_os = "macos"))]
fn memory() -> (Option<u64>, Option<u64>) {
    std::fs::read_to_string("/proc/meminfo").map_or((None, None), |text| parse_meminfo(&text))
}

pub fn read() -> Load {
    let cpus = std::thread::available_parallelism()
        .map_or(1, |count| u32::try_from(count.get()).unwrap_or(u32::MAX));
    let (free_memory, total_memory) = memory();
    Load {
        cpus,
        load: load_average(),
        free_memory,
        total_memory,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vm_stat_counts_pages_macos_can_hand_out() {
        let text = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\n\
Pages free:                               10.\n\
Pages active:                            500.\n\
Pages inactive:                            5.\n\
Pages speculative:                         1.\n";
        assert_eq!(parse_vm_stat(text), Some(16 * 16384));
    }

    #[test]
    fn meminfo_reads_available_and_total() {
        let text = "MemTotal:       16000 kB\nMemFree:  100 kB\nMemAvailable:    8000 kB\n";
        assert_eq!(parse_meminfo(text), (Some(8000 * 1024), Some(16000 * 1024)));
    }
}
