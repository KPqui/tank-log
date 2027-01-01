# Plan: "use your own AI", safely

Goal: Flowerphile is an adaptive journal that works offline on its own. Someone who wants to can let an AI of their choice (including one on their own computer) improve their plan, within limits.

## Rules
1. Off by default. Until switched on in Settings, nothing about AI appears anywhere.
2. The app never contacts an AI and holds no AI key. It only hands text to copy or share, on a tap.
3. No AI is named or preferred, and no link to one is built in.
4. Everything works without it. Nothing waits for an answer.

## What leaves the phone
- Shown in full before it is copied or shared.
- Included: medium and system, stage and day, measurements, what was done, open steps, what the app has learned.
- Only when ticked, each time: photos, own notes, strain name, earlier answers.
- Never: places, away dates and day notes, names of people, entries by guests, keys, links to stores.

## What comes back
- Pasted in by hand. Only a fixed format is read; everything else is shown as plain text.
- Every change is listed with its reason and starts unticked.
- It may add or move steps, suggest targets inside fixed bounds, and add tips marked "from your AI".
- It may not remove or tick off steps, touch urgent steps, delete or edit logs, or change settings, keys or stores.
- Advice text is marked "not checked by the app". Links are not clickable.
- One tap undoes the last applied answer.

## Screens
- Settings: one switch, "Use my own AI", with two lines on what it does.
- Plan: one panel, "Ask my AI": preview and ticks, copy or share, paste the answer, review, apply.

## What can fail
- A wrong or harmful suggestion: limits above, unticked by default, undo. Free advice text cannot be checked, only labelled.
- Whatever is sent is then held under that AI service's own terms; the screen says so. An AI on your own computer avoids this.
- Small local models may not follow the answer format; then the answer shows as text only.

## Build
Keep the old check-in code's format and checks, remove the rest (per-log questions, chat links, research buttons, downloadable skill), add tests for "never included" and "may not".
