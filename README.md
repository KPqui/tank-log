# Flowerphile

A grow journal that plans with you. Log what you see and measure; the app keeps a day-by-day plan for every plant and adjusts it to what it learns from your own logs.

**[Open the app](https://kpqui.github.io/tank-log/)** · [How to test the beta](https://kpqui.github.io/tank-log/start.html)

Status: private beta, moving fast. Built with an AI coding assistant.

## What it does
- **Today:** the steps that matter now, urgent ones first, each with a short how-to.
- **Log:** a few taps for what you did, numbers, photos and notes. It works offline and sends later.
- **Learns:** drinking, feeding strength and pH response are estimated from all comparable logs of a plant, newer ones counting more.
- **Away:** a care guide for whoever looks after the plants, as a print or as a small live page with instant feedback on readings.

## How it is built
- Plain JavaScript, HTML and SVG. No framework, no dependencies, no build step: what you see here is what runs.
- Installable web app; a service worker keeps it usable without a connection.
- Must also run on Safari 15.6 (old tablets); the checks refuse newer syntax.
- No server of its own. Data stays on the phone, or in a private GitHub repository the user owns.
- Changes made offline wait in IndexedDB and are replayed as small, repeatable edits, so a retry never adds anything twice.

| File | Job |
|---|---|
| `app.js` | screens, storage and sync (being split up) |
| `rules.js`, `steps.js`, `branches.js` | the plan: which step, when and why |
| `feed.js` | learning from logs: strength, pH, drinking |
| `outbox.js` | offline queue |
| `guest.js`, `guest.html`, `guestpage.js` | care guide and guest page |
| `howto.js`, `specimen.js`, `bgart.js` | drawings, generated as SVG |
| `knowledge/` | sourced reference pages used by the app |

## Security and privacy
- No trackers, no analytics, no accounts. The app contacts no AI service; using your own is optional and by copy and paste.
- Access keys are stored on the user's device only and sent only to the GitHub API.
- The only other service is a weather forecast, asked with the place the user has set.
- A guest link carries a key for **one** separate, otherwise empty repository, never for the journal. It sits in the `#` part of the address, which browsers don't send to the web server, and is removed from the address bar on opening. The owner sets it to expire shortly after the visit.
- The guest page has a strict content security policy. Everything a guest sends is checked before it becomes a log entry.
- Known limit: everyone with the same guest link shares one key. Passes per person need a small server and are planned.

## Run it
```sh
python3 -m http.server 8000   # then open http://localhost:8000
node tools/test.js            # checks
```

Ideas and known gaps: [LATER.md](LATER.md). No licence yet, so please ask before reusing anything.
