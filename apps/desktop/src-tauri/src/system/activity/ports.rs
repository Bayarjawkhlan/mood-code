use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listener {
    pub port: u16,
    pub address: String,
    pub pid: Option<u32>,
    pub process: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Merged {
    pub port: u16,
    pub addresses: Vec<String>,
    pub pid: Option<u32>,
    pub process: Option<String>,
}

fn port_of(address: &str) -> Option<u16> {
    address.rsplit_once(':')?.1.parse().ok()
}

// `lsof -nP -iTCP -sTCP:LISTEN -Fpcn`: a `p<pid>` line, its `c<command>`, then `f<fd>` and `n<address>` per socket.
#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "read on macOS; tested everywhere")
)]
pub fn parse_lsof(text: &str) -> Vec<Listener> {
    let mut out = Vec::new();
    let mut pid = None;
    let mut command = None;
    for line in text.lines() {
        let Some((tag, value)) = line.split_at_checked(1) else {
            continue;
        };
        match tag {
            "p" => {
                pid = value.parse().ok();
                command = None;
            }
            "c" => command = Some(value.to_string()),
            "n" => {
                // A connected socket reads `local->remote`; only listeners are asked for, but keep the local side.
                let local = value.split("->").next().unwrap_or(value);
                if let Some(port) = port_of(local) {
                    out.push(Listener {
                        port,
                        address: local.to_string(),
                        pid,
                        process: command.clone(),
                    });
                }
            }
            _ => {}
        }
    }
    out
}

// One `/proc/net/tcp` or `tcp6` table: listening rows (state 0A) as port, address and socket inode.
#[cfg_attr(
    not(target_os = "linux"),
    allow(dead_code, reason = "read on Linux; tested everywhere")
)]
pub fn parse_proc_net_tcp(text: &str) -> Vec<(u16, String, u64)> {
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let (local, state, inode) = (fields.get(1)?, fields.get(3)?, fields.get(9)?);
            if *state != "0A" {
                return None;
            }
            let (host, port) = local.split_once(':')?;
            let port = u16::from_str_radix(port, 16).ok()?;
            let host = proc_host(host)?;
            Some((port, format!("{host}:{port}"), inode.parse().ok()?))
        })
        .collect()
}

// The kernel prints each 32-bit word of the address in host order, which is little-endian on every target we ship.
fn proc_host(hex: &str) -> Option<String> {
    let words = (0..hex.len() / 8)
        .map(|at| {
            let word = u32::from_str_radix(hex.get(at * 8..at * 8 + 8)?, 16).ok()?;
            Some(word.to_le_bytes())
        })
        .collect::<Option<Vec<[u8; 4]>>>()?;
    match words.as_slice() {
        [ip] => Some(std::net::Ipv4Addr::from(*ip).to_string()),
        [a, b, c, d] => {
            let mut bytes = [0u8; 16];
            for (index, word) in [a, b, c, d].into_iter().enumerate() {
                bytes[index * 4..index * 4 + 4].copy_from_slice(word);
            }
            Some(format!("[{}]", std::net::Ipv6Addr::from(bytes)))
        }
        _ => None,
    }
}

// `netstat -ano -p TCP` and `-p TCPv6`. The state column is translated on non-English Windows, so a listener is
// told by its remote side, which is always port 0.
#[cfg_attr(
    not(windows),
    allow(dead_code, reason = "read on Windows; tested everywhere")
)]
pub fn parse_netstat(text: &str) -> Vec<Listener> {
    text.lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let [proto, local, remote, _state, pid] = fields.as_slice() else {
                return None;
            };
            if !proto.eq_ignore_ascii_case("TCP") || !remote.ends_with(":0") {
                return None;
            }
            Some(Listener {
                port: port_of(local)?,
                address: (*local).to_string(),
                pid: pid.parse().ok().filter(|pid| *pid != 0),
                process: None,
            })
        })
        .collect()
}

pub fn merge(listeners: Vec<Listener>) -> Vec<Merged> {
    let mut merged: BTreeMap<(u16, Option<u32>), Merged> = BTreeMap::new();
    for listener in listeners {
        let row = merged
            .entry((listener.port, listener.pid))
            .or_insert_with(|| Merged {
                port: listener.port,
                addresses: Vec::new(),
                pid: listener.pid,
                process: None,
            });
        if !row.addresses.contains(&listener.address) {
            row.addresses.push(listener.address);
        }
        if row.process.is_none() {
            row.process = listener.process;
        }
    }
    merged.into_values().collect()
}

#[cfg(target_os = "macos")]
pub fn list() -> Vec<Listener> {
    std::process::Command::new("lsof")
        .args(["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"])
        .output()
        .map(|output| parse_lsof(&String::from_utf8_lossy(&output.stdout)))
        .unwrap_or_default()
}

#[cfg(target_os = "linux")]
pub fn list() -> Vec<Listener> {
    let sockets: Vec<(u16, String, u64)> = ["/proc/net/tcp", "/proc/net/tcp6"]
        .iter()
        .filter_map(|path| std::fs::read_to_string(path).ok())
        .flat_map(|text| parse_proc_net_tcp(&text))
        .collect();
    let owners = socket_owners(&sockets.iter().map(|socket| socket.2).collect());
    sockets
        .into_iter()
        .map(|(port, address, inode)| Listener {
            port,
            address,
            pid: owners.get(&inode).copied(),
            process: None,
        })
        .collect()
}

// Only processes this user can read show their sockets, which covers everything Mood Code started.
#[cfg(target_os = "linux")]
fn socket_owners(inodes: &std::collections::HashSet<u64>) -> std::collections::HashMap<u64, u32> {
    let mut owners = std::collections::HashMap::new();
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return owners;
    };
    for entry in entries.flatten() {
        let Some(pid) = entry
            .file_name()
            .to_str()
            .and_then(|name| name.parse::<u32>().ok())
        else {
            continue;
        };
        let Ok(fds) = std::fs::read_dir(entry.path().join("fd")) else {
            continue;
        };
        for fd in fds.flatten() {
            let Ok(target) = std::fs::read_link(fd.path()) else {
                continue;
            };
            let inode = target
                .to_str()
                .and_then(|target| target.strip_prefix("socket:["))
                .and_then(|rest| rest.strip_suffix(']'))
                .and_then(|inode| inode.parse::<u64>().ok());
            if let Some(inode) = inode.filter(|inode| inodes.contains(inode)) {
                owners.entry(inode).or_insert(pid);
            }
        }
    }
    owners
}

#[cfg(windows)]
pub fn list() -> Vec<Listener> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    ["TCP", "TCPv6"]
        .iter()
        .filter_map(|proto| {
            std::process::Command::new("netstat")
                .args(["-ano", "-p", proto])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()
        })
        .flat_map(|output| parse_netstat(&String::from_utf8_lossy(&output.stdout)))
        .collect()
}

#[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
pub fn list() -> Vec<Listener> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lsof_fields_become_listeners() {
        let text = "p680\ncControlCenter\nf9\nn*:7000\nf10\nn[::1]:7000\np4002\ncnode\nf27\nn127.0.0.1:5173\n";
        let listeners = parse_lsof(text);
        assert_eq!(
            listeners,
            vec![
                Listener {
                    port: 7000,
                    address: "*:7000".into(),
                    pid: Some(680),
                    process: Some("ControlCenter".into()),
                },
                Listener {
                    port: 7000,
                    address: "[::1]:7000".into(),
                    pid: Some(680),
                    process: Some("ControlCenter".into()),
                },
                Listener {
                    port: 5173,
                    address: "127.0.0.1:5173".into(),
                    pid: Some(4002),
                    process: Some("node".into()),
                },
            ]
        );
    }

    #[test]
    fn lsof_skips_lines_without_a_port() {
        assert!(parse_lsof("p1\ncx\nnlocalhost\n\n").is_empty());
    }

    #[test]
    fn proc_net_tcp_keeps_listeners_only() {
        let text = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 41234 1 0000000000000000 100 0 0 10 0\n\
   1: 0100007F:A1B2 0100007F:1435 01 00000000:00000000 00:00000000 00000000  1000        0 41299 1 0000000000000000 20 4 30 10 -1\n";
        assert_eq!(
            parse_proc_net_tcp(text),
            vec![(5173, "127.0.0.1:5173".to_string(), 41234)]
        );
    }

    #[test]
    fn proc_net_tcp6_reads_ipv6_addresses() {
        let text = "  sl  local_address remote_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n\
   0: 00000000000000000000000001000000:1F90 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 777 1\n\
   1: 00000000000000000000000000000000:0016 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 778 1\n";
        assert_eq!(
            parse_proc_net_tcp(text),
            vec![
                (8080, "[::1]:8080".to_string(), 777),
                (22, "[::]:22".to_string(), 778)
            ]
        );
    }

    #[test]
    fn netstat_listeners_are_told_by_their_remote_port() {
        let text = "\nActive Connections\n\n  Proto  Local Address          Foreign Address        State           PID\n\
  TCP    0.0.0.0:135            0.0.0.0:0              ABHÖREN         1088\n\
  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       9001\n\
  TCP    127.0.0.1:50000        127.0.0.1:5173         ESTABLISHED     4242\n\
  TCP    [::]:445               [::]:0                 LISTENING       4\n\
  TCP    0.0.0.0:7              0.0.0.0:0              LISTENING       0\n";
        let ports: Vec<(u16, Option<u32>)> = parse_netstat(text)
            .iter()
            .map(|listener| (listener.port, listener.pid))
            .collect();
        assert_eq!(
            ports,
            vec![
                (135, Some(1088)),
                (5173, Some(9001)),
                (445, Some(4)),
                (7, None)
            ]
        );
    }

    #[test]
    fn merge_joins_one_process_port_across_addresses() {
        let listener = |address: &str, pid| Listener {
            port: 3000,
            address: address.into(),
            pid: Some(pid),
            process: Some("node".into()),
        };
        let merged = merge(vec![
            listener("127.0.0.1:3000", 1),
            listener("[::1]:3000", 1),
            listener("127.0.0.1:3000", 1),
            listener("*:3000", 2),
        ]);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].addresses, vec!["127.0.0.1:3000", "[::1]:3000"]);
        assert_eq!(merged[1].pid, Some(2));
    }
}
