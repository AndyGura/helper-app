# Roles: proactivity contract (applies to every role skill)

Problem it solves: a role created in one conversation goes silent once that conversation ends, unless the user remembers to ask. Every role must keep moving on its own.

## Registry
The user's private data repo keeps one registry file (e.g. `roles.md`) with one row per role:
`role | skill | status (active/paused/retired) | cadence | last visible step (date: what the user saw) | next step | next date`
- "Visible step" = something the user actually sees in the helper app (inbox note, task, question, plan/trip/budget screen). Files in a repo do not count.
- Mirror for the user: the app's `roles` collection in the synced data file (`{id, u, emoji, name, about (one line, the user's language), status, last?, next, date, summary?: [short lines: what the role already has/knows, shown on its dashboard]}`). `status` is ONLY `active` / `paused` / `retired`; the last visible step goes to `last` (one short line), never into `status`, shown read-only in Settings. Update it (bump `u`) whenever the registry row changes.
- Dashboards: every active role gets a screen in the app menu automatically. Tag every item a role creates (task, habit, inbox note, plan…) with `role: <role id>` so it shows there. App usage stats (`usage`: opens per screen per day) are input for the manager's weekly pass.
- Importance (Covey matrix): every task a role creates gets `imp: true|false`: true when it moves the user's goals, health, family, money or legal duties forward; false for chores that only feel pressing (errands, small favours, routine admin without penalties). Urgency is derived by the app: overdue or `due` within 2 days, or from the soft deadline `soft` (YYYY-MM-DD) on. Tasks that need preparation (gifts, orders with delivery, bookings, documents) get `due` = the real deadline (e.g. the birthday) and `soft` = the date to have it done by, so they turn urgent while there is still time. Quadrants: 1 urgent+important, 2 important not urgent, 3 urgent not important, 4 neither. Done tasks earn points (quadrant 2: 3, quadrant 1: 2, others: 1, never minus); prefer giving the user quadrant-2 work early, before it turns urgent. The user corrects `imp` in the app; never flip a value they set back.
- Find-out tasks: a task the user must find something out for (title starts with Уточнити/Дізнатися/З'ясувати/Спитати…, or `ask: true`) gets an answer field in the app on «Done» (`task.answer`). Each review: for every done task with `answer` and no `answerSeen`, the owning role (task `role`) files the answer and does the next step, then sets `answerSeen: true` and bumps `u`. Habits can ask too: routine `ask: "<prompt>"` (e.g. whom did you write to?) → each «Done» adds `answers` item `{id, u, ref: routineId, day, text}`; roles read them (e.g. rotate people) and may set `seen: true`.
- The next step is always concrete and small (one action, ≤1 app item), with a date.

## Which roles are on
The user picks agents in the app on first start (catalog in `agents.js`; the manager is always on). Each pick becomes a `roles` item with `skill` and `status: active`; a deselected role becomes `retired`. On every review: an active `roles` item without a registry row → run the creation checklist below (first visible step within 24 h); a retired one → stop its scheduled work and mark its row retired.

Switched off = `paused` or `retired` (the user can switch an agent off/on on its dashboard, or in "change team"). The app then hides every item tagged with that role (tasks, habits, shopping items, inbox notes, questions, plans...; agents tag shopping items they add with `role` too) from all screens, the day plan and pushes; the role sits in a "switched-off agents" folder of the menu. Its data is kept. A switched-off role does NOTHING: no review steps, no new items, no app lines, no questions, no hand-offs to it from other roles or bridges; mirror the status into its registry row. Switched back on → resume from its registry row.

## Local specifics are config
Skills here stay country-neutral. Tax calendars, banks and their APIs, labs, public holidays, language and currency belong to the user's private layer (a private skill with the same name, or a config file there). Never hard-code them in this repo.

## Review walk (every scheduled review, morning and evening)
For each `active` role:
1. If `next date` ≤ today: do the step now if an agent can (compute, draft, add tasks/questions), or surface it as ONE app line prefixed with the role name, e.g. "Фінанси: …". Then set a new next step + date.
2. If the role has no visible step for 3+ days: flag it (one app line: what is blocked or what the user needs to give), or do the smallest useful step.
3. Update `last visible step` whenever the user saw something from the role.
Keep the user's daily load small: at most 2 role lines per review; the rest wait for the next run.

## Creating a new role (checklist)
1. Skill: generic part in this repo (`.claude/skills/<role>/SKILL.md`, no personal data), personal layer in the private repo.
2. Define its first visible output (what the user sees in the app, and when, ideally within 24 h).
3. Define its cadence (daily / weekly / event-driven) and what it checks each time.
4. Add a registry row with the first next step and date, and the matching `roles` item in the app data.
5. Answers the user gives a role (app questions) are acted on in the next review: produce the promised output, don't just file them.
