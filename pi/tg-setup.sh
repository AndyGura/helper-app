#!/usr/bin/env bash
# Optional: lets the helper talk to utility bots from the user's own Telegram account (meter readings etc.).
# Run after setup.sh (needs GH_TOKEN with Contents: Read and write), from this folder: bash tg-setup.sh
set -e
cd "$(dirname "$0")"
ENV=~/.helper-push.env
[ -f "$ENV" ] || { echo "Run setup.sh first."; exit 1; }
npm install --omit=dev --silent
node tg-setup.mjs
LINE="*/15 * * * * cd $PWD && set -a && . $ENV && $(command -v node) tg-jobs.mjs >> ~/.helper-tg.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'tg-jobs.mjs'; echo "$LINE" ) | crontab -
echo "Done. Every 15 min the Pi checks data/tg-jobs.json in the data repo and runs due jobs. Log: tail ~/.helper-tg.log"
