// Light push job for a Raspberry Pi (cron every 15 min). Zero AI tokens.
// Reads data/app.json from the private data repo (read-only token), sends neutral Web Push reminders.
// Env: GH_TOKEN (fine-grained, Contents: Read), GH_REPO (owner/repo), VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT (mailto:...),
//      TZ_NAME (IANA zone, e.g. Europe/Berlin; default: the Pi's system zone), STATE (default ~/.helper-push.json),
//      GH_WATCH (GitHub user whose public repos are watched for new issues, PRs and comments by others; default: owner of GH_REPO; 'off' disables).
// Run: node notify.mjs   |   node notify.mjs test
import webpush from 'web-push';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const E = process.env, TZ = E.TZ_NAME || Intl.DateTimeFormat().resolvedOptions().timeZone, STATE = E.STATE || homedir() + '/.helper-push.json';
const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' })
  .formatToParts(new Date()).map(p => [p.type, p.value]));
const today = `${parts.year}-${parts.month}-${parts.day}`, min = +parts.hour * 60 + +parts.minute, weekend = ['Sat', 'Sun'].includes(parts.weekday);

const r = await fetch(`https://api.github.com/repos/${E.GH_REPO}/contents/data/app.json`, { headers: { Authorization: `Bearer ${E.GH_TOKEN}`, Accept: 'application/vnd.github.raw+json' } });
if (!r.ok) throw new Error('GitHub ' + r.status);
const data = await r.json(), sub = data.push?.sub;
if (!sub) { console.log('no push subscription in app.json yet'); process.exit(0); }
webpush.setVapidDetails(E.VAPID_SUBJECT || 'mailto:helper@example.com', E.VAPID_PUBLIC, E.VAPID_PRIVATE);

let state = {}; try { state = JSON.parse(readFileSync(STATE, 'utf8')); } catch {}
if (state.day !== today) state = { day: today, sent: [], pushed: (state.pushed || []).slice(-50), gh: state.gh };

// Reminders: [key, minute of day, condition, text]. Text stays neutral (others may see the lock screen).
// Items of switched-off agents (role status paused/retired) are never pushed.
const offRoles = new Set((data.roles || []).filter(r => r.status === 'paused' || r.status === 'retired').map(r => r.id));
const live = l => (l || []).filter(x => !x.role || !offRoles.has(x.role));
const open = live(data.tasks).filter(t => !t.done);
const due = open.filter(t => (t.due && t.due <= today) || (t.from && t.from <= today)).length; // `from`: remind ahead of the deadline
const freshNote = live(data.inbox).some(n => Date.now() - (n.u || 0) < 6 * 3600e3);
const rules = [
  ['morning', weekend ? 570 : 510, true, due ? `План на сьогодні готовий · ${due} на сьогодні` : 'План на сьогодні готовий'],
  ['note', 1305, freshNote, 'Є нотатка від помічника'],
  ['sleep', 1395, true, 'Час закруглятися 🌙'],
];
const send = (body, url, tag = 'helper') => webpush.sendNotification(sub, JSON.stringify({ title: 'Помічник', body, tag, url }));

if (process.argv[2] === 'test') { await send('Тест: нагадування працюють ✓'); console.log('sent test'); process.exit(0); }
// Ad-hoc pushes: inbox items with `push` (string = neutral body) are sent once, on the next run.
state.pushed = state.pushed || [];
for (const n of live(data.inbox).filter(n => n.push && !state.pushed.includes(n.id))) {
  try { await send(typeof n.push === 'string' ? n.push : 'Є нотатка від помічника'); state.pushed.push(n.id); console.log(today, 'adhoc', n.id, 'sent'); }
  catch (e) { console.error('adhoc', n.id, e.statusCode || e.message); }
}
for (const [key, at, cond, text] of rules) {
  if (!cond || state.sent.includes(key) || min < at || min > at + 30) continue; // fire once, within 30 min of the slot
  try { await send(text); state.sent.push(key); console.log(today, key, 'sent'); }
  catch (e) { console.error(key, e.statusCode || e.message); if (e.statusCode === 404 || e.statusCode === 410) console.error('Subscription expired: re-enable push in the app.'); }
}

// GitHub watch: new issues / PRs / comments by other people in the watched user's public repos (public search API, no token).
const watch = E.GH_WATCH || E.GH_REPO?.split('/')[0];
if (watch && watch !== 'off') try {
  const gh = async path => { const r = await fetch('https://api.github.com/' + path, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'helper-pi' } });
    if (!r.ok) throw new Error('GitHub watch ' + r.status); return r.json(); };
  const other = u => u && u.login.toLowerCase() !== watch.toLowerCase() && u.type !== 'Bot' && !u.login.endsWith('[bot]');
  const since = state.gh?.since || new Date(Date.now() - 3600e3).toISOString(), now = new Date().toISOString();
  const found = [];
  for (const kind of ['issue', 'pr']) {
    const res = await gh(`search/issues?per_page=30&q=${encodeURIComponent(`user:${watch} is:${kind} updated:>=${since.slice(0, 19)}Z`)}`);
    for (const it of res.items || []) {
      const repo = it.repository_url.split('/').pop(), what = kind === 'pr' ? 'PR' : 'issue';
      if (it.created_at >= since && other(it.user)) found.push([`Нове ${what} у ${repo}: ${it.title}`, it.html_url]);
      else if (it.comments) for (const c of await gh(`repos/${watch}/${repo}/issues/${it.number}/comments?since=${since}`))
        if (other(c.user)) { found.push([`Коментар у ${repo}#${it.number}: ${it.title}`, c.html_url]); break; }
    }
  }
  for (const [body, url] of found.slice(0, 5)) { await send(body, url, url); console.log(now, 'gh', url); }
  state.gh = { since: now };
} catch (e) { console.error('gh watch', e.message); }
writeFileSync(STATE, JSON.stringify(state));
