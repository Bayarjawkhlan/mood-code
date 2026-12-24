use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use zbus::blocking::{Connection, MessageIterator};
use zbus::zvariant::{DynamicType, OwnedObjectPath, OwnedValue, Value};
use zbus::{MatchRule, message::Type};

use super::key::KeyEvent;
use super::{Blocked, Hear, Heard, TriggerKey};

const BUS: &str = "org.freedesktop.portal.Desktop";
const PATH: &str = "/org/freedesktop/portal/desktop";
const SHORTCUTS: &str = "org.freedesktop.portal.GlobalShortcuts";
const APP_ID: &str = "io.github.bayarjawkhlan.moodcode";
const SHORTCUT: &str = "dictate";

type Options<'a> = HashMap<&'a str, Value<'a>>;

pub fn property(
    connection: &Connection,
    (bus, path, interface): (&str, &str, &str),
    name: &str,
) -> zbus::Result<OwnedValue> {
    let properties = Some("org.freedesktop.DBus.Properties");
    connection
        .call_method(Some(bus), path, properties, "Get", &(interface, name))?
        .body()
        .deserialize()
}

pub fn is_there() -> bool {
    Connection::session()
        .and_then(|session| property(&session, (BUS, PATH, SHORTCUTS), "version"))
        .is_ok()
}

// The portal answers with a signal, which can come before the call returns.
fn ask(
    session: &Connection,
    method: &str,
    token: &str,
    body: &(impl Serialize + DynamicType),
) -> zbus::Result<HashMap<String, OwnedValue>> {
    let name = session
        .unique_name()
        .map(|name| name.trim_start_matches(':').replace('.', "_"))
        .unwrap_or_default();
    let rule = MatchRule::builder()
        .msg_type(Type::Signal)
        .interface("org.freedesktop.portal.Request")?
        .member("Response")?
        .path(format!("{PATH}/request/{name}/{token}"))?
        .build();
    let mut answers = MessageIterator::for_match_rule(rule, session, None)?;
    session.call_method(Some(BUS), PATH, Some(SHORTCUTS), method, body)?;
    let answer = answers
        .next()
        .ok_or_else(|| zbus::Error::Failure("The desktop did not answer.".to_owned()))??;
    let (code, results): (u32, HashMap<String, OwnedValue>) = answer.body().deserialize()?;
    if code == 0 {
        Ok(results)
    } else {
        Err(zbus::Error::Failure(
            "The desktop did not set up the key.".to_owned(),
        ))
    }
}

// Names from the freedesktop.org shortcuts specification. A desktop may ignore them and let the user choose.
fn wish(key: TriggerKey) -> &'static str {
    match key {
        TriggerKey::ControlLeft => "Control_L",
        TriggerKey::ControlRight => "Control_R",
        TriggerKey::AltLeft => "Alt_L",
        TriggerKey::AltRight => "Alt_R",
        TriggerKey::MetaLeft => "Super_L",
        TriggerKey::MetaRight => "Super_R",
    }
}

pub struct Keys {
    session: Option<Connection>,
    is_held: Arc<AtomicBool>,
}

impl Keys {
    pub fn listen(key: TriggerKey, hear: Hear) -> Self {
        let is_held = Arc::new(AtomicBool::new(false));
        let session = match Connection::session() {
            Ok(session) => session,
            Err(error) => {
                hear(Heard::Lost(Blocked::Other(error.to_string())));
                return Self {
                    session: None,
                    is_held,
                };
            }
        };
        let (connection, held) = (session.clone(), Arc::clone(&is_held));
        std::thread::spawn(move || {
            let lost = match follow(&connection, key, &hear, &held) {
                Ok(()) => "The desktop took the key away.".to_owned(),
                Err(error) => error.to_string(),
            };
            hear(Heard::Lost(Blocked::Other(lost)));
        });
        Self {
            session: Some(session),
            is_held,
        }
    }

    pub fn is_held(&self) -> bool {
        self.is_held.load(Ordering::SeqCst)
    }
}

impl Drop for Keys {
    // Ends the portal's session, and with it the thread that follows its signals.
    fn drop(&mut self) {
        if let Some(session) = self.session.take() {
            let _ = session.close();
        }
    }
}

// The desktop only tells of the shortcut itself, so nothing else that is typed is seen.
fn follow(
    session: &Connection,
    key: TriggerKey,
    hear: &Hear,
    is_held: &AtomicBool,
) -> zbus::Result<()> {
    // Newer portals want to know which app asks. Older ones do not know the call.
    let _ = session.call_method(
        Some(BUS),
        PATH,
        Some("org.freedesktop.host.portal.Registry"),
        "Register",
        &(APP_ID, Options::new()),
    );
    let created = ask(
        session,
        "CreateSession",
        "create",
        &(Options::from([
            ("handle_token", Value::from("create")),
            ("session_handle_token", Value::from("moodcode")),
        ]),),
    )?;
    let handle: String = created
        .get("session_handle")
        .cloned()
        .ok_or(zbus::Error::InvalidReply)?
        .try_into()?;
    let handle = OwnedObjectPath::try_from(handle)?;
    let rule = MatchRule::builder()
        .msg_type(Type::Signal)
        .interface(SHORTCUTS)?
        .path(PATH)?
        .build();
    let signals = MessageIterator::for_match_rule(rule, session, None)?;
    let shortcut = Options::from([
        ("description", Value::from("Dictate")),
        ("preferred_trigger", Value::from(wish(key))),
    ]);
    ask(
        session,
        "BindShortcuts",
        "bind",
        &(
            &handle,
            vec![(SHORTCUT, shortcut)],
            "",
            Options::from([("handle_token", Value::from("bind"))]),
        ),
    )?;
    hear(Heard::Ready);
    for signal in signals {
        let signal = signal?;
        let header = signal.header();
        let event = match header.member().map(|member| member.as_str()) {
            Some("Activated") => KeyEvent::Down,
            Some("Deactivated") => KeyEvent::Up,
            _ => continue,
        };
        is_held.store(event == KeyEvent::Down, Ordering::SeqCst);
        hear(Heard::Key(event));
    }
    Ok(())
}
