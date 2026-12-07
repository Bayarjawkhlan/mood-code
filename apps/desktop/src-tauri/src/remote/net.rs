use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AddressKind {
    Lan,
    Tailscale,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetAddress {
    pub ip: String,
    pub kind: AddressKind,
    pub interface: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PeerKind {
    Lan,
    Tailscale,
    Local,
    Other,
}

fn is_tailscale_v4(ip: Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    a == 100 && (64..128).contains(&b)
}

fn is_tailscale_v6(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    segments[0] == 0xfd7a && segments[1] == 0x115c && segments[2] == 0xa1e0
}

pub fn classify(ip: IpAddr) -> Option<AddressKind> {
    match ip {
        IpAddr::V4(ip) if is_tailscale_v4(ip) => Some(AddressKind::Tailscale),
        IpAddr::V4(ip) if ip.is_private() => Some(AddressKind::Lan),
        _ => None,
    }
}

// Carrier-grade NAT uses 100.64.0.0/10 too, so the range alone does not mean Tailscale: the interface must be
// Tailscale's (utun on macOS, tailscale0 or "Tailscale" elsewhere) or also carry a Tailscale IPv6 address.
fn interface_kind(
    ip: IpAddr,
    interface: &str,
    tailscale_v6: &HashSet<String>,
) -> Option<AddressKind> {
    match classify(ip)? {
        AddressKind::Tailscale => {
            let name = interface.to_ascii_lowercase();
            let tailscale = name.starts_with("utun")
                || name.starts_with("tailscale")
                || tailscale_v6.contains(interface);
            tailscale.then_some(AddressKind::Tailscale)
        }
        kind => Some(kind),
    }
}

pub fn peer_kind(ip: IpAddr) -> PeerKind {
    let ip = match ip {
        IpAddr::V6(v6) => v6
            .to_ipv4_mapped()
            .map(IpAddr::V4)
            .unwrap_or(IpAddr::V6(v6)),
        other => other,
    };
    if ip.is_loopback() {
        return PeerKind::Local;
    }
    match ip {
        IpAddr::V6(v6) if is_tailscale_v6(v6) => PeerKind::Tailscale,
        _ => match classify(ip) {
            Some(AddressKind::Lan) => PeerKind::Lan,
            Some(AddressKind::Tailscale) => PeerKind::Tailscale,
            None => PeerKind::Other,
        },
    }
}

pub fn addresses() -> Vec<NetAddress> {
    let interfaces = match if_addrs::get_if_addrs() {
        Ok(interfaces) => interfaces,
        Err(error) => {
            eprintln!("Could not list network interfaces: {error}");
            return Vec::new();
        }
    };
    let interfaces: Vec<_> = interfaces
        .into_iter()
        .filter(|interface| {
            !interface.is_loopback() && interface.oper_status != if_addrs::IfOperStatus::Down
        })
        .collect();
    let tailscale_v6: HashSet<String> = interfaces
        .iter()
        .filter(|interface| matches!(interface.ip(), IpAddr::V6(v6) if is_tailscale_v6(v6)))
        .map(|interface| interface.name.clone())
        .collect();
    let mut found: Vec<NetAddress> = interfaces
        .into_iter()
        .filter_map(|interface| {
            let ip = interface.ip();
            interface_kind(ip, &interface.name, &tailscale_v6).map(|kind| NetAddress {
                ip: ip.to_string(),
                kind,
                interface: interface.name,
            })
        })
        .collect();
    found.sort_by(|a, b| (a.kind as u8, &a.ip).cmp(&(b.kind as u8, &b.ip)));
    found.dedup_by(|a, b| a.ip == b.ip);
    found
}

pub fn tailscale_address(addresses: &[NetAddress]) -> Option<Ipv4Addr> {
    addresses
        .iter()
        .find(|address| address.kind == AddressKind::Tailscale)
        .and_then(|address| address.ip.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v4(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn private_ranges_are_lan() {
        for ip in ["10.0.0.5", "172.16.1.1", "172.31.255.255", "192.168.1.20"] {
            assert_eq!(classify(v4(ip)), Some(AddressKind::Lan), "{ip}");
        }
        for ip in ["172.32.0.1", "8.8.8.8", "169.254.1.1", "127.0.0.1"] {
            assert_eq!(classify(v4(ip)), None, "{ip}");
        }
    }

    #[test]
    fn the_cgnat_range_is_tailscale() {
        assert_eq!(classify(v4("100.64.0.1")), Some(AddressKind::Tailscale));
        assert_eq!(
            classify(v4("100.101.102.103")),
            Some(AddressKind::Tailscale)
        );
        assert_eq!(
            classify(v4("100.127.255.254")),
            Some(AddressKind::Tailscale)
        );
        assert_eq!(classify(v4("100.128.0.1")), None);
        assert_eq!(classify(v4("100.63.255.255")), None);
        assert_eq!(classify("fd7a:115c:a1e0::1".parse().unwrap()), None);
    }

    #[test]
    fn peers_are_labelled() {
        assert_eq!(peer_kind(v4("127.0.0.1")), PeerKind::Local);
        assert_eq!(
            peer_kind("::ffff:192.168.1.4".parse().unwrap()),
            PeerKind::Lan
        );
        assert_eq!(peer_kind(v4("100.90.1.2")), PeerKind::Tailscale);
        assert_eq!(
            peer_kind("fd7a:115c:a1e0::9".parse().unwrap()),
            PeerKind::Tailscale
        );
        assert_eq!(peer_kind(v4("203.0.113.9")), PeerKind::Other);
    }

    #[test]
    fn a_cgnat_address_is_tailscale_only_on_a_tailscale_interface() {
        let none = HashSet::new();
        let ip = v4("100.101.102.103");
        assert_eq!(interface_kind(ip, "en0", &none), None);
        assert_eq!(interface_kind(ip, "eth0", &none), None);
        for name in ["utun4", "tailscale0", "Tailscale"] {
            assert_eq!(
                interface_kind(ip, name, &none),
                Some(AddressKind::Tailscale),
                "{name}"
            );
        }
        let with_v6 = HashSet::from(["en5".to_owned()]);
        assert_eq!(
            interface_kind(ip, "en5", &with_v6),
            Some(AddressKind::Tailscale)
        );
        assert_eq!(
            interface_kind(v4("192.168.1.20"), "en0", &none),
            Some(AddressKind::Lan)
        );
        assert_eq!(interface_kind(v4("8.8.8.8"), "utun4", &none), None);
    }

    #[test]
    fn tailscale_listening_picks_only_a_tailscale_address() {
        let addresses = [
            NetAddress {
                ip: "192.168.1.20".into(),
                kind: AddressKind::Lan,
                interface: "en0".into(),
            },
            NetAddress {
                ip: "100.90.1.2".into(),
                kind: AddressKind::Tailscale,
                interface: "utun3".into(),
            },
        ];
        assert_eq!(
            tailscale_address(&addresses),
            Some(Ipv4Addr::new(100, 90, 1, 2))
        );
        assert_eq!(tailscale_address(&addresses[..1]), None);
    }
}
