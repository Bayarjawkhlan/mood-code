# 0031. A paired phone has the desktop's powers for agent work

- Date: 2026-12-25
- Status: Accepted

## Context

[ADR 0016](0016-direct-encrypted-phone-connection.md) kept a phone from changing a thread's access level or model, so
that a phone could never raise what a thread may do. The slash commands of the agent CLIs were refused for the same
reason: `/model` and `/permissions` are typed as prompts.

That limit had stopped protecting anything. A phone could already open a terminal on the computer, which runs any
command, and set the default access level that new threads start with. What was left of the rule only sent the owner
back to the computer in the middle of a task.

## Decision

- **A paired phone may do for a thread what the desktop may**: change its model, effort and access level, run the agent's
  slash commands, manage its queue, send review notes, rename, pin and fork it, and rewind it with its files.
- **Only within the areas the phone has.** Each area is a capability with its own commands and checked input. There is no
  free setting key, no path outside the thread's folder, and no command that runs something the desktop would not run.
- **`/model`, `/permissions` and the like stay refused as prompts.** Model and access change through `setThreadChoice`,
  so the desktop and every phone show what the thread really runs with.
- **The phone asks for Face ID, a fingerprint or the passcode before a risky action**, such as raising a thread to Full
  access or rewinding files.

## Why

Pairing is the decision that counts. It needs the desktop's QR code and Allow on its screen, and it gives a terminal. A
second, smaller set of rights behind it made the phone weaker without making a lost phone less dangerous.

The check before a risky action is on the phone, because it answers a question only the phone can: is the owner holding
it now. It covers an unlocked phone in someone else's hand and a tap by mistake.

## Cost

- The check does not protect against a stolen device key. The desktop cannot tell whether the phone asked, and does not
  claim to. Whoever has the key has these powers until the device is revoked in Settings → Devices, which cuts the
  connection at once.
- Every new area widens what a stolen key can do, so each one needs its own input checks and limits on the desktop.
- The risky actions are listed in the phone app, so a new one has to be added there.

## Alternatives

- Keep the limit and ask on the desktop: the owner is away from it, which is why they use the phone.
- Ask for a signature from a key that the phone unlocks with Face ID: it would stop a copied device key, but not a phone
  that is controlled, and it needs a second key per device in the handshake that is waiting for its outside review.
