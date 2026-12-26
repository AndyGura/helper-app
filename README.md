# Helper PWA (MVP)

Generic, local-first PWA. No build step, no backend, no personal data in code.

- `crypto.js` — encrypted vault (PIN → PBKDF2 → AES-GCM in localStorage), every 5th wrong PIN locks the pad for a growing time (1, 5, 15, 60, 180, then 480 min), the 50th wipes it, auto-lock after 60 s in background.
- `logic.js` — rule-based "Що мені робити?" picker (tasks by deadline/focus + daily routines by time window, late-night prefers short items). Node-testable.
- Tasks tab: Covey quadrants (`Logic.quadrant`: task `imp` + urgency from `due`), only this week's tasks split, later ones collapsed; weekly points for done tasks (`Logic.weekScore`), important-not-urgent pays most.
- `app.js` — Ukrainian UI: home button + focus timer (end timestamp, wake lock, sound, iOS Shortcut fallback `FocusTimer`), shopping by store, tasks & routines, JSON import/export.

- Face ID: optional WebAuthn platform passkey checked before the PIN (local gate; the PIN still derives the key).
- `github.js` — syncs app data to `data/app.json` in a private data repo via a fine-grained token (settings, chat, timer stay on device).
- `agents.js` — onboarding catalog of agents (roles) the user picks on first start; the manager is always on. Localizable text, no country rules. Skills: `.claude/skills/`.
- Documents (☰ → Документи): files of the data repo listed in its `docs` collection (`{id, u, title, path, group?, date?, note?}`), fetched on demand with the token, kept in memory only; share (Web Share API) or download.
- `chat.js` — Claude chat from the browser with your own API key (Opus 5.5 or Haiku 5.5), context from repo files, tools: add task / shopping item / journal note.

Run locally: `python3 -m http.server`. Hosted on GitHub Pages from `main` (root). Personal data never lives here: import it via Налаштування → Імпорт.

TODO: Web Push from the Pi, calendar.
