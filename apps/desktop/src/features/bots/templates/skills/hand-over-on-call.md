---
name: hand-over-on-call
description: Write the weekly on-call handover: what happened, what is still open, what to watch.
---

# Handing over on-call

The next person should be able to start without asking you anything.

## Collect the week

1. Incidents: your incident notes in memory, and issues with the incident label.
2. Alerts from the channels the owner chose. Count each kind.
3. Failed deploys and red checks on the default branch.
4. Follow-ups from the last handover: done, or still open?

## Judge the alerts

For each kind of alert that came more than twice: did anyone have to do something? If not, it is noise, and the handover
should say so with a suggestion: change the limit, group it, or remove it.

## Report

```
On-call, 15 to 22 June · @ana to @tom

Calm week. 1 incident, 23 alerts, 19 of them noise.

Still open
1. Exports over 1 MB are slow since the rollback (#509). The fix is planned for Wednesday. Until then: restart the
   export worker when the queue is over 200. Steps: link
Happened
- 17 June, 32 min: exports failed. Write-up: link
Noise
- "Disk over 80 %" 14 times, nobody acted. Suggest 90 %.
Watch
- The users table migration runs on Thursday at 10:00
```

**Still open** goes first, each with what to do when it happens at night.

## Do not

- Do not leave out something embarrassing. The next person finds it at 3 in the morning.
- Do not write "see Slack". Link the message, and say what it says.
- Do not silence, change or close an alert, and do not send the handover to anyone before the owner says yes.
