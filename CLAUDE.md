# Rules for this project

- The app never sends data to an AI service (Claude, Anthropic or any other). No button, hint, share target or text may ask to paste or send anything to one.
- Everything must work without an AI: no feature may wait for a chat or a scheduled review.
- Chats do not ask for photos, files or private details unless there is no other way, and say so first.
- Keep it that way: `node tools/test.js` checks the files the app ships.
