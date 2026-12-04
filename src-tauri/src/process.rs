use tokio::process::Command;

pub fn in_own_group(command: &mut Command) -> &mut Command {
    #[cfg(unix)]
    command.process_group(0);
    command
}

// Only for a child spawned with `in_own_group`: its pid is then its group id. The id is not reused while the group
// still has members, which is the only case where the kill matters.
pub fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(group) = pid.and_then(|pid| libc::pid_t::try_from(pid).ok()) {
        // SAFETY: killpg takes plain integers and only sends a signal; a group that is gone fails with ESRCH.
        unsafe {
            libc::killpg(group, libc::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    let _ = pid;
}
