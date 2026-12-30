# Push reminders from a Raspberry Pi

What you get: 3 neutral notifications a day on the phone (the Pi's local time, or `TZ_NAME` in the env file): plan 08:30 (weekends 09:30), coach note 21:45 (only if there is a fresh one), sleep 23:15.
How it works: every 15 min the Pi reads `data/app.json` from the private data repo and sends a push. No AI, no server, no open ports, nothing to forward on the router.

Time: ~15 min. You need: the laptop, the Pi (on, in the network), the phone with the helper app on the home screen.

---

## 1. On the laptop: create a read-only GitHub token (browser, 2 min)

1. Open https://github.com/settings/personal-access-tokens/new
2. Name: `pi-push`. Expiration: 1 year (or "No expiration").
3. Repository access → **Only select repositories** → your private data repo (the one the app syncs to).
4. Permissions → Repository permissions → **Contents: Read-only**. Nothing else.
5. **Generate token**, copy it (starts with `github_pat_`). Keep the tab open, you paste it in step 3.

## 2. On the laptop: connect to the Pi

```bash
ssh pi@raspberrypi.local      # or ssh <user>@<pi-ip>
```
Everything below in section 3 runs **in this ssh window, i.e. on the Pi**.

## 3. On the Pi: get the code and run setup

```bash
# Node 18+ and tools (skip what you already have; check with: node -v)
sudo apt update && sudo apt install -y git nodejs npm qrencode

# Get the code (public repo, no login needed)
cd ~ && git clone <URL of this repo>.git helper-app
cd ~/helper-app/pi

# Time zone: reminders use the Pi's clock. Check with: timedatectl
# If wrong: sudo timedatectl set-timezone <Region/City>

# Setup: asks for the repo and the token, creates keys, installs the cron job
bash setup.sh
```
When asked:
- `Data repo`: `owner/repo` of your private data repo (same as in the app's ⚙️)
- `GitHub token`: paste the token from step 1 (input is hidden, that's fine)

At the end it prints the **public key** and a **QR code** with it.

## 4. On the phone: turn push on

1. Point the iPhone camera at the QR code on the laptop screen → tap the text → **Copy**.
   (No QR? Copy the key from the terminal and send it to yourself, e.g. Telegram "Saved messages".)
2. Open the helper app **from the home-screen icon** (push does not work in Safari tabs).
3. ⚙️ → **Нагадування** → paste into `VAPID public key` → **Зберегти ключ**.
4. **Увімкнути нагадування** → allow notifications. The app syncs the subscription to the repo.

## 5. On the Pi: test

Wait ~1 min for the sync, then:
```bash
cd ~/helper-app/pi && set -a && . ~/.helper-push.env && node notify.mjs test
```
The phone should show "Тест: нагадування працюють ✓". Done, cron does the rest.

---

## Optional: nightly bank sync (monobank)

Read-only: the monobank personal API cannot move money. By default only aggregates go to the data repo (`data/bank.json`: balances, credit limits, monthly spending by category, top merchants); full transactions only if you opt in (below); never account ids. The monobank token stays only in `~/.helper-push.env` on the Pi.

1. **Laptop, GitHub (1 min):** https://github.com/settings/personal-access-tokens → open the Pi token → Edit → Repository permissions → **Contents: Read and write** → Update. (The Pi now writes one file.)
2. **Pi (ssh):**
```bash
cd ~/helper-app && git pull && cd pi && bash bank-setup.sh
```
Paste the monobank token when asked (hidden). You should see `TEST OK: N accounts`. A first full sync then runs in the background (~5–10 min, the API allows 1 request per minute); later it runs nightly at 03:17.
- Check: `tail ~/.helper-bank.log` → `sync OK`.
- Optional, full transactions too (one file per month in `data/bank-tx/`, private repo only): `echo BANK_RAW=1 >> ~/.helper-push.env`.
- New monobank token: run `bash bank-setup.sh` again. Stop: `crontab -e`, delete the `bank-mono.mjs` line.
- `GitHub write 403`: step 1 not done. `monobank 403`: token wrong or revoked.

## Optional: talk to utility bots from your own Telegram account

For chores done through a service's Telegram bot (e.g. meter readings): the Pi logs in as **your** Telegram account and runs short scripted dialogs that the helper writes into the data repo (`data/tg-jobs.json`); every answer of the bot goes back to `data/tg-results.json`. Cron every 15 min, a Telegram connection only when a job is due. It contacts only the bots you list at setup (and only real bots), whatever the jobs file says. The login session stays only in `~/.helper-push.env`. Revoke any time: Telegram → Settings → Devices → end the session.

1. **Laptop, browser (3 min):** https://my.telegram.org → log in with your phone → **API development tools** → create an app (any name, platform "Other") → keep the tab with `api_id` and `api_hash` open.
2. **GitHub:** the Pi token needs **Contents: Read and write** (same as the bank sync, step 1 there).
3. **Pi (ssh):**
```bash
cd ~/helper-app && git pull && cd pi && bash tg-setup.sh
```
Paste `api_id`, `api_hash` (hidden), the bots it may talk to (`@bot_one @bot_two`), your phone number, the login code Telegram sends to your app, and the 2FA password if you have one. It prints "Logged in as …".
- Log: `tail ~/.helper-tg.log`. Change the bot list: run `bash tg-setup.sh` again (logs in again).
- `session revoked or invalid`: the session was ended in Telegram → run setup again. Stop: `crontab -e`, delete the `tg-jobs.mjs` line, and end the session in Telegram.
- Job format: the comment at the top of `tg-jobs.mjs`.

## Optional: in-app chat through Claude (your claude.ai subscription, no API key)

Every 2 min the Pi checks for memos without an answer and starts a Claude Code scheduled task once; that session reads the memos from the data repo, does what they ask and writes the answers back (shown under the memo in the app). Each start is one cloud session on your plan; at most 30 starts per hour.

1. Browser: https://claude.ai/code/routines → open the chat task (prompt: answer memos without `result`) → menu next to its name → **Edit** → in the **Trigger** row click **+** → **API**.
2. Copy the **Fire URL**, click **Generate token**, copy the token (`sk-ant-oat01-…`, shown once). You don't need **Save changes**.
3. On the Pi: `cd ~/helper-app/pi && git pull && bash chat-setup.sh`, paste the URL and the token (hidden). It saves them in `~/.helper-push.env`, installs the cron job and starts one test session.
4. Log: `tail ~/.helper-chat.log`. New token (lost or leaked): **Regenerate** in the same panel, run `bash chat-setup.sh` again. Turn off: `crontab -e`, delete the `chat.mjs` line.

## Later

- **Ad-hoc push**: add an `inbox` item with `"push": "<neutral text>"` to `data/app.json`; it is sent once on the next run (≤15 min).

- **GitHub watch**: the same cron pushes new issues, pull requests and comments by other people in your public repos (owner of the data repo; other user: `GH_WATCH=<user>` in `~/.helper-push.env`, `GH_WATCH=off` to stop). Tapping the push opens the issue. Public API, no token.

- **Logs**: `tail ~/.helper-push.log` (on the Pi).
- **Update code**: `cd ~/helper-app && git pull` (on the Pi).
- **New phone**: install the app, set PIN, ⚙️ repo + token, **Синхронізувати зараз**, then **Увімкнути нагадування на цьому телефоні**. The VAPID key comes with the sync (saved with the last subscription), so no Pi access is needed. Only if the key field is empty: on the Pi `grep VAPID_PUBLIC ~/.helper-push.env`.
- **"Subscription expired" in the log**: on the phone press **Увімкнути нагадування** again.
- **"GitHub 401"**: token expired → make a new one (step 1), then on the Pi `nano ~/.helper-push.env`, replace `GH_TOKEN=`.
- **Re-run setup from scratch**: `rm ~/.helper-push.env && bash setup.sh` (new keys → repeat step 4).
- **Stop**: `crontab -e` and delete the `notify.mjs` line.
