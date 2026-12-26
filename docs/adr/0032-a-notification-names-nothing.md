# 0032. A notification to a phone names nothing

- Date: 2026-12-25
- Status: Accepted

## Context

A phone hears from the desktop only while they are connected, and iOS ends that connection soon after the app goes to
the background. Then nobody learns that a thread waits. Waking a phone needs Apple's or Google's push service, and
[ADR 0016](0016-direct-encrypted-phone-connection.md) says that the desktop talks to the phone directly, encrypted, and
that nobody in between sees anything.

## Decision

- **A push is a knock, not a message.** The text is one of three: "A thread needs you", "A thread finished", "A thread
  failed". The data is one random id. No title, project, bot, path, branch, agent text, computer name or owner goes in.
- **The phone asks what it was about.** After it connected over the encrypted connection it sends the id back, and the
  desktop answers with the thread or job. The desktop keeps the id in memory only, for one device and one day.
- **Off until the owner turns it on**, per phone and per event, on the phone. Without a token from the phone the desktop
  never contacts the push service.
- **Only while mobile connections are on.** With them off, or for a phone that is no longer paired, the desktop does not
  contact the push service.
- **Only when that phone is not there.** A phone that answers over its connection after the event gets its events as before. One
  whose connection is silent, or that said its app goes to the background, counts as away.
- **Expo's push service carries it**, because the phone app is built with Expo. The desktop sends to it directly, over TLS.

ADR 0016 still holds for all content: what a thread says goes to a paired phone over the encrypted connection and
nowhere else.

## What the services see

| Who                      | Sees                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| Expo                     | The computer's IP address, the phone's push token, one of the three texts, the time          |
| Apple or Google          | The phone, that it is Mood Code, the same text and the time, from Expo                       |
| Expo, Apple and Google   | The random id, and a random name per thread and phone that lets a new notification replace the old one |

So they can learn when agents work and how often they stop, and that two notifications are about the same thing. They
cannot learn which thread, project or computer it is.

## Cost

- When threads finish is itself information, and it leaves the computer for as long as this is on. That is why it is
  opt-in.
- Whoever has a push token can send that phone a notification with any text. The desktop keeps tokens in a file of their
  own that only the user can read (`push-tokens`, 0600), never logs them or sends them to a phone, and drops them when the
  phone is revoked, turns this off, or is no longer known to Expo. Opening a notification only sends its id to the paired
  desktop, so a forged one opens nothing.
- The text cannot say what happened, so the owner has to open the app to find out.
- A restart of the desktop forgets the ids. The phone then opens its list instead of the thread.
- A push can be late, or lost while the computer sleeps or is offline.

## Alternatives

- Send the title, encrypted with a key that both sides have: iOS shows it only through a notification service extension
  with that key in a shared keychain group. It can come later without changing what is decided here.
- Talk to Apple and Google without Expo: the desktop would need the app's signing keys, and every copy of Mood Code would
  carry them.
- A server of our own: it would see the same, and ADR 0016 has none.
- Keep the connection open in the background: iOS does not allow it for this kind of app.
