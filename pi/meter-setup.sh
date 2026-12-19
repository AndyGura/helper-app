#!/usr/bin/env bash
# Optional: Telegram bot that asks for meter photos each month and saves them to the data repo.
# Run after setup.sh (needs GH_TOKEN with Contents: Read and write), from this folder: bash meter-setup.sh
set -e
cd "$(dirname "$0")"
ENV=~/.helper-push.env
[ -f "$ENV" ] || { echo "Run setup.sh first."; exit 1; }
read -rsp "Telegram bot token from @BotFather (hidden, paste and press Enter): " T; echo
[ -n "$T" ] || { echo "Empty token."; exit 1; }
read -rp "Day of month to ask for photos [10]: " DAY; DAY=${DAY:-10}
umask 077
{ grep -v -E '^(TG_TOKEN|TG_CHAT_ID|METER_DAY)=' "$ENV" || true; echo "TG_TOKEN=$T"; echo "METER_DAY=$DAY"; } > "$ENV.tmp" && mv "$ENV.tmp" "$ENV" && chmod 600 "$ENV"
set -a; . "$ENV"; set +a
echo; echo "Now open the bot in Telegram on your phone and send it /start. Press Enter here when done."; read -r
ID=$(node meter-bot.mjs chat)
{ grep -v '^TG_CHAT_ID=' "$ENV"; echo "TG_CHAT_ID=$ID"; } > "$ENV.tmp" && mv "$ENV.tmp" "$ENV" && chmod 600 "$ENV"
set -a; . "$ENV"; set +a
node meter-bot.mjs ask
NODE=$(command -v node)
POLL="*/5 * * * * cd $PWD && set -a && . $ENV && $NODE meter-bot.mjs >> ~/.helper-meter.log 2>&1"
ASKL="0 10 $DAY * * cd $PWD && set -a && . $ENV && $NODE meter-bot.mjs ask >> ~/.helper-meter.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'meter-bot.mjs'; echo "$POLL"; echo "$ASKL" ) | crontab -
echo "Done: the bot just sent you its request. Reply with a test photo; within 5 min it answers \"saved\"."
echo "It asks again on day $DAY of each month at 10:00. Log: tail ~/.helper-meter.log"
