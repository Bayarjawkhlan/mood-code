use std::process::Command;

// Apps opened from Finder get launchd's minimal PATH, so agent CLIs in ~/.local/bin or nvm are not found.
// Read PATH from the user's login shell once, before any thread starts.
pub fn inherit_login_path() {
    if cfg!(windows) {
        return;
    }
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let Ok(output) = Command::new(shell)
        .args(["-ilc", "printf '__PATH__%s' \"$PATH\""])
        .output()
    else {
        return;
    };
    let text = String::from_utf8_lossy(&output.stdout);
    if let Some(path) = text
        .rsplit("__PATH__")
        .next()
        .filter(|path| !path.trim().is_empty())
    {
        // SAFETY: called at the top of main, before Tauri or tokio spawn any thread.
        unsafe { std::env::set_var("PATH", path.trim()) };
    }
}
