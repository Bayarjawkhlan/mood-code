use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::process::{Child, Command};
use tokio::time::{Instant, sleep, timeout};

use crate::app::window::NO_DISPLAY_ENV;
use crate::error::{AppError, AppResult};
use crate::remote::grants::{GRANTS_DIR, LISTENING_FILE};

// Lets a test run point at a stand-in for `ssh`; release builds ignore it.
#[cfg(debug_assertions)]
const PROGRAM_ENV: &str = "MOOD_CODE_SSH";
const IDENTIFIER: &str = "io.github.bayarjawkhlan.moodcode";
const OUTPUT_PREFIX: &str = "mood-code-";
// Starting the app on the other machine and waiting for its server can take a minute on a cold Linux box.
const BOOTSTRAP_WAIT: Duration = Duration::from_secs(100);
const TUNNEL_WAIT: Duration = Duration::from_secs(20);
const GRANT_SECS: u64 = 5 * 60;
// A config that includes itself stops here instead of recursing forever.
const MAX_INCLUDES: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTarget {
    pub host: String,
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHost {
    pub alias: String,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Listening {
    pub port: u16,
    pub key: String,
    pub name: String,
    pub version: String,
    // Set when the script turned on the other app's server (This computer only), so the user can be told.
    #[serde(skip)]
    pub turned_on: bool,
}

pub enum Bootstrap<'a> {
    // Adding an environment: may turn on the other app's server for SSH, and says so.
    Status,
    // A later session: never changes the other app's settings.
    Reconnect,
    Grant {
        token_hex: &'a str,
        secret_hex: &'a str,
    },
}

fn is_pattern(alias: &str) -> bool {
    alias.contains(['*', '?', '!'])
}

fn keyword(line: &str) -> Option<(String, &str)> {
    let line = line.trim();
    if line.is_empty() || line.starts_with('#') {
        return None;
    }
    let split = line.find(|char: char| char.is_whitespace() || char == '=')?;
    let (key, rest) = line.split_at(split);
    let value = rest
        .trim_start_matches(|char: char| char.is_whitespace())
        .trim_start_matches('=')
        .trim();
    Some((key.to_ascii_lowercase(), value.trim_matches('"')))
}

// Only what a host picker needs: named hosts and what their blocks set. Patterns and Match blocks are skipped, and
// an Include counts wherever it is, since the hosts it names are real aliases either way.
pub fn parse_config(text: &str, include: &mut dyn FnMut(&str) -> Vec<String>) -> Vec<SshHost> {
    let mut hosts: Vec<SshHost> = Vec::new();
    let mut current: Vec<usize> = Vec::new();
    for line in text.lines() {
        let Some((key, value)) = keyword(line) else {
            continue;
        };
        match key.as_str() {
            "host" => {
                current.clear();
                for alias in value.split_whitespace().filter(|alias| !is_pattern(alias)) {
                    let at = hosts
                        .iter()
                        .position(|host| host.alias == alias)
                        .unwrap_or_else(|| {
                            hosts.push(SshHost {
                                alias: alias.to_owned(),
                                host_name: None,
                                user: None,
                                port: None,
                            });
                            hosts.len() - 1
                        });
                    current.push(at);
                }
            }
            "match" => current.clear(),
            "include" => {
                let texts: Vec<String> = value.split_whitespace().flat_map(&mut *include).collect();
                for text in texts {
                    for host in parse_config(&text, include) {
                        if !hosts.iter().any(|known| known.alias == host.alias) {
                            hosts.push(host);
                        }
                    }
                }
            }
            // The first value ssh reads for a host wins, so a later block never overrides it.
            "hostname" | "user" | "port" => {
                for &at in &current {
                    let host = &mut hosts[at];
                    match key.as_str() {
                        "hostname" => {
                            host.host_name.get_or_insert_with(|| value.to_owned());
                        }
                        "user" => {
                            host.user.get_or_insert_with(|| value.to_owned());
                        }
                        _ => {
                            if host.port.is_none() {
                                host.port = value.parse().ok();
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }
    hosts
}

fn glob_files(pattern: &Path) -> Vec<PathBuf> {
    let (Some(folder), Some(name)) = (pattern.parent(), pattern.file_name()) else {
        return Vec::new();
    };
    let name = name.to_string_lossy();
    if !name.contains('*') {
        return vec![pattern.to_path_buf()];
    }
    let Ok(matcher) = globset::Glob::new(&name).map(|glob| glob.compile_matcher()) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = std::fs::read_dir(folder)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .filter(|path| path.file_name().is_some_and(|file| matcher.is_match(file)))
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

pub fn read_hosts(home: &Path) -> Vec<SshHost> {
    let ssh_dir = home.join(".ssh");
    let Ok(text) = std::fs::read_to_string(ssh_dir.join("config")) else {
        return Vec::new();
    };
    let mut includes = 0;
    let mut include = |pattern: &str| -> Vec<String> {
        includes += 1;
        if includes > MAX_INCLUDES {
            return Vec::new();
        }
        let path = match pattern.strip_prefix("~/") {
            Some(rest) => home.join(rest),
            None if Path::new(pattern).is_absolute() => PathBuf::from(pattern),
            None => ssh_dir.join(pattern),
        };
        glob_files(&path)
            .iter()
            .filter_map(|file| std::fs::read_to_string(file).ok())
            .collect()
    };
    let mut hosts = parse_config(&text, &mut include);
    hosts.sort_by_key(|host| host.alias.to_lowercase());
    hosts
}

fn valid_word(text: &str, extra: &[char]) -> bool {
    !text.is_empty()
        && text.len() <= 253
        && !text.starts_with('-')
        && text.chars().all(|char| {
            char.is_ascii_alphanumeric() || matches!(char, '.' | '-' | '_') || extra.contains(&char)
        })
}

// `user@host` in the host field fills the user too; nothing that could read as an ssh option gets through.
pub fn clean_target(host: &str, user: &str, port: Option<u16>) -> AppResult<SshTarget> {
    let host = host.trim();
    let user = user.trim();
    let (user, host) = match host.split_once('@') {
        Some((given, host)) if user.is_empty() => (given, host),
        _ => (user, host),
    };
    if !valid_word(host, &[':']) {
        return Err(AppError::msg(format!(
            "\"{host}\" is not a host name, alias or address."
        )));
    }
    if !user.is_empty() && !valid_word(user, &['@']) {
        return Err(AppError::msg(format!("\"{user}\" is not a user name.")));
    }
    if port == Some(0) {
        return Err(AppError::msg("The port must be a number from 1 to 65535."));
    }
    Ok(SshTarget {
        host: host.to_owned(),
        user: (!user.is_empty()).then(|| user.to_owned()),
        port,
    })
}

// BatchMode: ssh never stops to ask for a password or a host key, which this window could not answer.
pub fn connection_args(target: &SshTarget) -> Vec<String> {
    let mut args = vec![
        "-o".into(),
        "BatchMode=yes".into(),
        "-o".into(),
        "ConnectTimeout=10".into(),
    ];
    if let Some(port) = target.port {
        args.extend(["-p".into(), port.to_string()]);
    }
    if let Some(user) = &target.user {
        args.extend(["-l".into(), user.clone()]);
    }
    args
}

pub fn bootstrap_args(target: &SshTarget) -> Vec<String> {
    let mut args = connection_args(target);
    args.extend([
        "-T".into(),
        "--".into(),
        target.host.clone(),
        "sh -s".into(),
    ]);
    args
}

pub fn tunnel_args(target: &SshTarget, local_port: u16, remote_port: u16) -> Vec<String> {
    let mut args = connection_args(target);
    args.extend([
        "-N".into(),
        "-o".into(),
        "ExitOnForwardFailure=yes".into(),
        "-o".into(),
        "ServerAliveInterval=15".into(),
        "-o".into(),
        "ServerAliveCountMax=3".into(),
        "-L".into(),
        format!("127.0.0.1:{local_port}:127.0.0.1:{remote_port}"),
        "--".into(),
        target.host.clone(),
    ]);
    args
}

// Runs in the other machine's `sh` from stdin, so the grant's secret is never on a command line there.
pub fn bootstrap_script(mode: &Bootstrap<'_>) -> String {
    // Turning the server on keeps it off the network (localhost) even if it once listened on all addresses.
    let setup = match mode {
        Bootstrap::Reconnect => {
            r#"  if [ ! -f "$dir/remote.json" ] || grep -q '"enabled": *false' "$dir/remote.json"; then say "state:disabled"; exit 0; fi
"#
        }
        Bootstrap::Status | Bootstrap::Grant { .. } => {
            r#"  if [ ! -f "$dir/remote.json" ]; then
    printf '{"version":1,"enabled":true,"listen":"localhost"}' > "$dir/remote.json.tmp" && mv "$dir/remote.json.tmp" "$dir/remote.json" || exit 1
    say "changed:on"
  elif grep -q '"enabled": *false' "$dir/remote.json"; then
    sed -e 's/"enabled": *false/"enabled": true/' -e 's/"listen": *"[a-z]*"/"listen": "localhost"/' "$dir/remote.json" > "$dir/remote.json.tmp" && mv "$dir/remote.json.tmp" "$dir/remote.json" || exit 1
    say "changed:on"
  fi
"#
        }
    };
    let grant = match mode {
        Bootstrap::Status | Bootstrap::Reconnect => String::new(),
        Bootstrap::Grant {
            token_hex,
            secret_hex,
        } => format!(
            r#"mkdir -p "$dir/{GRANTS_DIR}" || exit 1
expires=$(( $(date +%s) + {GRANT_SECS} ))
printf '%s %s\n' '{secret_hex}' "$expires" > "$dir/{GRANTS_DIR}/{token_hex}.tmp" && mv "$dir/{GRANTS_DIR}/{token_hex}.tmp" "$dir/{GRANTS_DIR}/{token_hex}" || exit 1
"#
        ),
    };
    format!(
        r#"umask 077
os=$(uname -s)
if [ -n "${{MOOD_CODE_DATA_DIR:-}}" ]; then dir=$MOOD_CODE_DATA_DIR
elif [ "$os" = Darwin ]; then dir="$HOME/Library/Application Support/{IDENTIFIER}"
else dir="${{XDG_DATA_HOME:-$HOME/.local/share}}/{IDENTIFIER}"; fi
say() {{ echo "{OUTPUT_PREFIX}$1"; }}
listening() {{
  [ -f "$dir/{LISTENING_FILE}" ] || return 1
  pid=$(sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$dir/{LISTENING_FILE}")
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}}
if ! listening; then
  me=$(id -u)
  if pgrep -u "$me" -x mood-code >/dev/null 2>&1 || pgrep -u "$me" -x "Mood Code" >/dev/null 2>&1; then say "state:off"; exit 0; fi
  mkdir -p "$dir" || exit 1
{setup}  if [ "$os" = Darwin ]; then
    if [ -n "${{MOOD_CODE_DATA_DIR:-}}" ]; then open -g -a "Mood Code" --env "MOOD_CODE_DATA_DIR=$dir" --args --hidden
    else open -g -a "Mood Code" --args --hidden; fi || {{ say "state:missing"; exit 0; }}
  else
    app=$(command -v mood-code) || {{ say "state:missing"; exit 0; }}
    if [ -n "${{DISPLAY:-}}${{WAYLAND_DISPLAY:-}}" ]; then nohup "$app" --hidden >/dev/null 2>&1 &
    elif command -v xvfb-run >/dev/null 2>&1; then {NO_DISPLAY_ENV}=1 nohup xvfb-run -a "$app" --hidden >/dev/null 2>&1 &
    else say "state:nodisplay"; exit 0; fi
  fi
  tries=0
  until listening; do
    tries=$((tries + 1))
    [ "$tries" -gt 180 ] && {{ say "state:timeout"; exit 0; }}
    sleep 0.5
  done
fi
{grant}say "listening:$(cat "$dir/{LISTENING_FILE}")"
"#
    )
}

pub fn parse_output(output: &str, host: &str) -> AppResult<Listening> {
    let mut turned_on = false;
    for line in output.lines() {
        let Some(rest) = line.trim().strip_prefix(OUTPUT_PREFIX) else {
            continue;
        };
        if rest == "changed:on" {
            turned_on = true;
            continue;
        }
        if let Some(json) = rest.strip_prefix("listening:") {
            let listening: Listening = serde_json::from_str(json).map_err(|_| {
                AppError::msg(format!(
                    "Mood Code on {host} answered with something unexpected."
                ))
            })?;
            return Ok(Listening {
                turned_on,
                ..listening
            });
        }
        let message = match rest.strip_prefix("state:").unwrap_or(rest) {
            "off" => format!(
                "Mood Code is open on {host} but does not accept connections. There, turn on Settings → Devices → Allow mobile connections (This computer only is enough for SSH)."
            ),
            "disabled" => format!(
                "Phone and desktop access is off in Mood Code on {host}. There, turn on Settings → Devices → Allow mobile connections (This computer only is enough for SSH)."
            ),
            "missing" => format!("Mood Code is not installed on {host}. Install it there first."),
            "nodisplay" => format!(
                "{host} has no display to start Mood Code on. Install xvfb (xvfb-run) there, or start Mood Code yourself."
            ),
            "timeout" => {
                format!("Mood Code on {host} did not start in time. Start it there and try again.")
            }
            _ => continue,
        };
        return Err(AppError::msg(message));
    }
    Err(AppError::msg(format!(
        "{host} did not run the Mood Code setup. Check that it has a POSIX shell."
    )))
}

pub fn ssh_error(stderr: &str, host: &str) -> AppError {
    let lower = stderr.to_lowercase();
    let message = if lower.contains("permission denied") {
        format!(
            "SSH could not log in to {host} with a key. Add your key to ssh-agent (ssh-add) or ~/.ssh/config; passwords are not supported."
        )
    } else if lower.contains("host key verification failed")
        || lower.contains("remote host identification has changed")
    {
        format!(
            "{host}'s host key is not trusted yet. Run `ssh {host}` once in Terminal to check and accept it."
        )
    } else if lower.contains("could not resolve hostname") {
        format!("Could not find {host}. Check the host name or the alias in ~/.ssh/config.")
    } else if lower.contains("connection refused")
        || lower.contains("timed out")
        || lower.contains("no route")
    {
        format!(
            "Could not reach {host} over SSH. Check that it is on and that SSH (Remote Login) is enabled."
        )
    } else {
        let detail = stderr
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("")
            .trim();
        if detail.is_empty() {
            format!("SSH to {host} failed.")
        } else {
            format!("SSH to {host} failed: {detail}")
        }
    };
    AppError::msg(message)
}

pub(crate) fn program() -> OsString {
    #[cfg(debug_assertions)]
    if let Some(program) = std::env::var_os(PROGRAM_ENV).filter(|program| !program.is_empty()) {
        return program;
    }
    "ssh".into()
}

pub async fn bootstrap(target: &SshTarget, mode: &Bootstrap<'_>) -> AppResult<Listening> {
    let mut child = Command::new(program())
        .args(bootstrap_args(target))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run ssh: {error}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(bootstrap_script(mode).as_bytes()).await?;
    }
    let output = timeout(BOOTSTRAP_WAIT, child.wait_with_output())
        .await
        .map_err(|_| {
            AppError::msg(format!("{} did not answer over SSH in time.", target.host))
        })??;
    let stdout = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() && !stdout.contains(OUTPUT_PREFIX) {
        return Err(ssh_error(
            &String::from_utf8_lossy(&output.stderr),
            &target.host,
        ));
    }
    parse_output(&stdout, &target.host)
}

pub struct Tunnel {
    pub port: u16,
    _child: Child,
}

fn free_port() -> AppResult<u16> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0")?;
    Ok(listener.local_addr()?.port())
}

// Ready once the local end accepts a connection; ssh exiting first means the forward failed.
pub async fn open_tunnel(target: &SshTarget, remote_port: u16) -> AppResult<Tunnel> {
    let port = free_port()?;
    let mut child = Command::new(program())
        .args(tunnel_args(target, port, remote_port))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run ssh: {error}")))?;
    let deadline = Instant::now() + TUNNEL_WAIT;
    loop {
        if let Some(_status) = child.try_wait()? {
            let mut stderr = String::new();
            if let Some(mut pipe) = child.stderr.take() {
                use tokio::io::AsyncReadExt;
                let _ = pipe.read_to_string(&mut stderr).await;
            }
            return Err(ssh_error(&stderr, &target.host));
        }
        if tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .is_ok()
        {
            // A full pipe would stall ssh, so whatever it prints from now on is read and dropped.
            if let Some(mut pipe) = child.stderr.take() {
                tauri::async_runtime::spawn(async move {
                    let _ = tokio::io::copy(&mut pipe, &mut tokio::io::sink()).await;
                });
            }
            return Ok(Tunnel {
                port,
                _child: child,
            });
        }
        if Instant::now() >= deadline {
            return Err(AppError::msg(format!(
                "The SSH tunnel to {} did not open in time.",
                target.host
            )));
        }
        sleep(Duration::from_millis(150)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = r#"
# work
Host studio studio.local
    HostName 192.168.1.20
    User Me
    Port 2222

Host *.internal !secret
    User ops

Host build-box
  hostname=build.example.com
  port = 22

Host studio
    HostName ignored.example.com

Include extra.conf

Match host foo
    User nobody
"#;

    #[test]
    fn hosts_come_from_named_blocks_and_the_first_value_wins() {
        let mut included = Vec::new();
        let hosts = parse_config(CONFIG, &mut |pattern| {
            included.push(pattern.to_owned());
            vec![
                "Host pi\n  User pi\n".to_owned(),
                "Host studio\n  User other\n".to_owned(),
            ]
        });
        assert_eq!(included, vec!["extra.conf"]);
        let aliases: Vec<_> = hosts.iter().map(|host| host.alias.as_str()).collect();
        assert_eq!(aliases, vec!["studio", "studio.local", "build-box", "pi"]);
        assert_eq!(
            hosts[0],
            SshHost {
                alias: "studio".into(),
                host_name: Some("192.168.1.20".into()),
                user: Some("Me".into()),
                port: Some(2222)
            }
        );
        assert_eq!(hosts[2].host_name.as_deref(), Some("build.example.com"));
        assert_eq!(hosts[2].port, Some(22));
        assert_eq!(hosts[3].user.as_deref(), Some("pi"));
    }

    #[test]
    fn includes_read_files_and_globs_beside_the_config() {
        let home = tempfile::tempdir().unwrap();
        let ssh = home.path().join(".ssh");
        std::fs::create_dir_all(ssh.join("conf.d")).unwrap();
        std::fs::write(ssh.join("config"), "Include conf.d/*.conf\nHost zeta\n").unwrap();
        std::fs::write(ssh.join("conf.d/a.conf"), "Host alpha\n  Port 2200\n").unwrap();
        std::fs::write(ssh.join("conf.d/b.txt"), "Host skipped\n").unwrap();
        let hosts = read_hosts(home.path());
        let aliases: Vec<_> = hosts.iter().map(|host| host.alias.as_str()).collect();
        assert_eq!(aliases, vec!["alpha", "zeta"]);
        assert_eq!(hosts[0].port, Some(2200));
        assert!(read_hosts(&home.path().join("nobody")).is_empty());
    }

    #[test]
    fn targets_refuse_anything_that_reads_as_an_option() {
        let target = clean_target(" me@studio.local ", "", Some(2222)).unwrap();
        assert_eq!(target.user.as_deref(), Some("me"));
        assert_eq!(target.host, "studio.local");
        assert_eq!(clean_target("studio", " ", None).unwrap().user, None);
        assert_eq!(clean_target("fe80::1", "", None).unwrap().host, "fe80::1");
        for host in ["-oProxyCommand=x", "", "a b", "studio;rm", "x\ny"] {
            assert!(clean_target(host, "", None).is_err(), "{host}");
        }
        assert!(clean_target("studio", "-l", None).is_err());
        assert!(clean_target("studio", "", Some(0)).is_err());
    }

    #[test]
    fn arguments_keep_the_host_after_the_options() {
        let target = SshTarget {
            host: "studio".into(),
            user: Some("me".into()),
            port: Some(2222),
        };
        let args = bootstrap_args(&target);
        assert_eq!(
            args,
            [
                "-o",
                "BatchMode=yes",
                "-o",
                "ConnectTimeout=10",
                "-p",
                "2222",
                "-l",
                "me",
                "-T",
                "--",
                "studio",
                "sh -s"
            ]
        );
        let tunnel = tunnel_args(
            &SshTarget {
                host: "pi".into(),
                user: None,
                port: None,
            },
            50001,
            47321,
        );
        assert!(tunnel.contains(&"BatchMode=yes".to_owned()));
        assert!(tunnel.contains(&"127.0.0.1:50001:127.0.0.1:47321".to_owned()));
        assert_eq!(&tunnel[tunnel.len() - 2..], ["--", "pi"]);
    }

    #[test]
    fn output_lines_turn_into_the_listening_server_or_a_reason() {
        let ok = "Welcome!\nmood-code-listening:{\"pid\":4,\"port\":47321,\"key\":\"AAAA\",\"name\":\"Studio\",\"version\":\"0.1.0\"}\n";
        let listening = parse_output(ok, "studio").unwrap();
        assert_eq!((listening.port, listening.name.as_str()), (47321, "Studio"));
        assert!(
            parse_output("mood-code-state:off", "studio")
                .unwrap_err()
                .to_string()
                .contains("Allow mobile")
        );
        assert!(parse_output("mood-code-state:missing", "studio").is_err());
        assert!(parse_output("nothing here", "studio").is_err());
        assert!(
            ssh_error("me@studio: Permission denied (publickey).", "studio")
                .to_string()
                .contains("ssh-add")
        );
    }

    // The script runs on the other machine; here it runs against a test data dir with the server already up.
    #[cfg(unix)]
    #[test]
    fn the_script_writes_a_grant_and_reports_the_server() {
        let dir = tempfile::tempdir().unwrap();
        let listening = format!(
            "{{\"pid\":{},\"port\":47400,\"key\":\"KEY\",\"name\":\"Studio\",\"version\":\"0.1.0\"}}",
            std::process::id()
        );
        std::fs::write(dir.path().join(LISTENING_FILE), &listening).unwrap();
        let token = "ab".repeat(16);
        let secret = "cd".repeat(32);
        let script = bootstrap_script(&Bootstrap::Grant {
            token_hex: &token,
            secret_hex: &secret,
        });
        let output = std::process::Command::new("sh")
            .arg("-s")
            .env("MOOD_CODE_DATA_DIR", dir.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .and_then(|mut child| {
                use std::io::Write;
                child.stdin.take().unwrap().write_all(script.as_bytes())?;
                child.wait_with_output()
            })
            .unwrap();
        let stdout = String::from_utf8_lossy(&output.stdout);
        let parsed = parse_output(&stdout, "studio").unwrap();
        assert_eq!((parsed.port, parsed.key.as_str()), (47400, "KEY"));
        let grant = std::fs::read_to_string(dir.path().join(GRANTS_DIR).join(&token)).unwrap();
        let token_id: [u8; 16] = [0xab; 16];
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        assert!(grant.starts_with(&secret));
        assert_eq!(
            *crate::remote::grants::redeem(dir.path(), &token_id, now).unwrap(),
            [0xcd; 32]
        );
    }

    // Stand-ins for uname, pgrep and open, so the script takes the macOS path, sees no app and "starts" one that
    // reports this test process as its pid, without launching anything.
    #[cfg(unix)]
    fn run_setup(mode: &Bootstrap<'_>, config: Option<&str>) -> (String, Option<String>) {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let bin = tempfile::tempdir().unwrap();
        let listening = format!(
            "{{\"pid\":{},\"port\":47400,\"key\":\"KEY\",\"name\":\"Studio\",\"version\":\"0.1.0\"}}",
            std::process::id()
        );
        for (name, body) in [
            ("uname", "echo Darwin".to_owned()),
            ("pgrep", "exit 1".to_owned()),
            (
                "open",
                format!("printf '%s' '{listening}' > \"$MOOD_CODE_DATA_DIR/{LISTENING_FILE}\""),
            ),
        ] {
            let path = bin.path().join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        if let Some(config) = config {
            std::fs::write(dir.path().join("remote.json"), config).unwrap();
        }
        let output = std::process::Command::new("sh")
            .arg("-s")
            .env("MOOD_CODE_DATA_DIR", dir.path())
            .env(
                "PATH",
                format!(
                    "{}:{}",
                    bin.path().display(),
                    std::env::var("PATH").unwrap()
                ),
            )
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .and_then(|mut child| {
                use std::io::Write;
                child
                    .stdin
                    .take()
                    .unwrap()
                    .write_all(bootstrap_script(mode).as_bytes())?;
                child.wait_with_output()
            })
            .unwrap();
        (
            String::from_utf8_lossy(&output.stdout).into_owned(),
            std::fs::read_to_string(dir.path().join("remote.json")).ok(),
        )
    }

    #[cfg(unix)]
    #[test]
    fn adding_turns_the_server_on_for_localhost_and_says_so() {
        let (stdout, config) = run_setup(
            &Bootstrap::Status,
            Some(r#"{"version":1,"enabled":false,"listen":"all","port":47400}"#),
        );
        assert!(parse_output(&stdout, "studio").unwrap().turned_on);
        assert_eq!(
            config.as_deref(),
            Some(r#"{"version":1,"enabled": true,"listen": "localhost","port":47400}"#)
        );
        let (stdout, config) = run_setup(&Bootstrap::Status, None);
        assert!(parse_output(&stdout, "studio").unwrap().turned_on);
        assert!(config.unwrap().contains(r#""listen":"localhost""#));
        let on = r#"{"version":1,"enabled":true,"listen":"all"}"#;
        let (stdout, config) = run_setup(&Bootstrap::Status, Some(on));
        assert!(!parse_output(&stdout, "studio").unwrap().turned_on);
        assert_eq!(config.as_deref(), Some(on));
    }

    #[cfg(unix)]
    #[test]
    fn a_reconnect_never_turns_the_server_back_on() {
        let off = r#"{"version":1,"enabled":false,"listen":"all"}"#;
        let (stdout, config) = run_setup(&Bootstrap::Reconnect, Some(off));
        assert!(
            parse_output(&stdout, "studio")
                .unwrap_err()
                .to_string()
                .contains("access is off")
        );
        assert_eq!(config.as_deref(), Some(off));
        let (stdout, config) = run_setup(&Bootstrap::Reconnect, None);
        assert!(parse_output(&stdout, "studio").is_err());
        assert_eq!(config, None);
        let on = r#"{"version":1,"enabled":true,"listen":"localhost"}"#;
        let (stdout, _) = run_setup(&Bootstrap::Reconnect, Some(on));
        assert!(!parse_output(&stdout, "studio").unwrap().turned_on);
    }
}
