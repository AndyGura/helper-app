#!/usr/bin/env bash
# In-app chat: stores the scheduled task's Fire URL and API token on the Pi only, installs the cron job.
# Run after setup.sh, from this folder: bash chat-setup.sh   (run again to replace the token)
set -e
cd "$(dirname "$0")"
ENV=~/.helper-push.env
[ -f "$ENV" ] || { echo "Run setup.sh first."; exit 1; }
read -rp "Fire URL (https://api.anthropic.com/v1/claude_code/routines/trig_.../fire): " URL
case "$URL" in https://api.anthropic.com/*/fire) ;; *) echo "That doesn't look like a Fire URL."; exit 1;; esac
read -rsp "API token (sk-ant-oat01-..., hidden): " TOKEN; echo
[ -n "$TOKEN" ] || { echo "Empty token."; exit 1; }
umask 077
{ grep -vE '^CLAUDE_FIRE_(URL|TOKEN)=' "$ENV" || true; echo "CLAUDE_FIRE_URL=$URL"; echo "CLAUDE_FIRE_TOKEN=$TOKEN"; } > "$ENV.tmp" && mv "$ENV.tmp" "$ENV" && chmod 600 "$ENV"
LINE="*/2 * * * * cd $PWD && set -a && . $ENV && $(command -v node) chat.mjs >> ~/.helper-chat.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'chat.mjs'; echo "$LINE" ) | crontab -
echo "Saved. Testing the token (starts one short Claude session)..."
set -a; . "$ENV"; set +a
node chat.mjs test && echo "OK: the chat is on. Write in the app's memo field; the answer comes there in a few minutes. Log: tail ~/.helper-chat.log"
