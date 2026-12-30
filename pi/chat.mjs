// In-app chat through a Claude Code scheduled task (runs on the user's claude.ai subscription, no API key).
// Cron every 2 min: if data/app.json has memos without `result` that were not sent yet, POST the task's /fire
// endpoint once; the fired session reads the memos from the data repo itself and writes the answers as `result`.
// Env: GH_TOKEN, GH_REPO (from setup.sh), CLAUDE_FIRE_URL, CLAUDE_FIRE_TOKEN (from chat-setup.sh),
//      CHAT_STATE (default ~/.helper-chat.json). Run: node chat.mjs   |   node chat.mjs test
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const E = process.env, STATE = E.CHAT_STATE || homedir() + '/.helper-chat.json';
const fire = async text => {
  const r = await fetch(E.CLAUDE_FIRE_URL, { method: 'POST', body: JSON.stringify({ text }), headers: {
    Authorization: `Bearer ${E.CLAUDE_FIRE_TOKEN}`, 'anthropic-beta': 'experimental-cc-routine-2026-04-01',
    'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' } });
  const body = await r.text();
  if (!r.ok) throw new Error(`fire ${r.status} ${body.slice(0, 300)}`);
  return body;
};
const stamp = new Date().toISOString();
if (process.argv[2] === 'test') { console.log(await fire('Test run from the Pi: check that the setup works, change nothing.')); process.exit(0); }

const r = await fetch(`https://api.github.com/repos/${E.GH_REPO}/contents/data/app.json`, { headers: { Authorization: `Bearer ${E.GH_TOKEN}`, Accept: 'application/vnd.github.raw+json' } });
if (!r.ok) throw new Error('GitHub ' + r.status);
const data = await r.json();
let state = { fired: [] }; try { state = JSON.parse(readFileSync(STATE, 'utf8')); } catch {}
const fresh = (data.memos || []).filter(m => !m.result && !state.fired.includes(m.id));
if (!fresh.length) process.exit(0);
try {
  await fire('New memos: ' + fresh.map(m => m.id).join(', '));
  state.fired = [...state.fired, ...fresh.map(m => m.id)].slice(-200);
  writeFileSync(STATE, JSON.stringify(state));
  console.log(stamp, 'fired for', fresh.map(m => m.id).join(','));
} catch (e) { console.error(stamp, e.message); if (/ 401/.test(e.message)) console.error('Token rejected: run bash chat-setup.sh again with a new token.'); }
