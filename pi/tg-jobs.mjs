// Runs scripted dialogs with bots from the user's own Telegram account. Zero AI tokens; cron every 15 min (tg-setup.sh).
// Jobs are written by the helper into the data repo, data/tg-jobs.json:
//   { "jobs": [ { "id": "meters_2027_01", "bot": "@some_bot", "at": "2027-01-10T10:00", "values": { "cold": "517" },
//                 "steps": [ { "send": "/start" }, { "click": "показ" }, { "expect": "номер|особов" }, { "send": "{cold}" }, { "wait": 3 } ] } ] }
//   send: a message ({name} = values.name) · click: the first button whose label matches the regex (last bot message with buttons)
//   { "click": "...", "sharePhone": true }: a "share my phone number" button (only when the step says so)
//   expect: the bot's last message must match the regex, else the job stops as failed · wait: seconds.
//   A job with only steps [{ "send": "/start" }] is a way to explore a bot: the transcript shows its texts and buttons.
// Results (with the bot's full transcript) go to data/tg-results.json; a job runs once (delete its result to run it again).
// Safety: only bots listed in TG_BOTS on this machine (and only accounts Telegram marks as bots) are ever contacted,
// whatever the jobs file says. Env: TG_API_ID, TG_API_HASH, TG_SESSION, TG_BOTS, GH_TOKEN (Read and write), GH_REPO.
import { TelegramClient, Api } from 'telegram';
import { generateRandomBigInt } from 'telegram/Helpers.js';
import { StringSession } from 'telegram/sessions/index.js';
const E = process.env, JOBS = 'data/tg-jobs.json', RES = 'data/tg-results.json';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || '').trim().replace(/^@/, '').toLowerCase();
const allowed = new Set((E.TG_BOTS || '').split(/[\s,]+/).map(norm).filter(Boolean));

async function ghGet(path) {
  const r = await fetch(`https://api.github.com/repos/${E.GH_REPO}/contents/${path}`, { headers: { Authorization: `Bearer ${E.GH_TOKEN}`, Accept: 'application/vnd.github+json' } });
  if (r.status === 404) return { data: null };
  if (!r.ok) throw new Error(`GitHub read ${r.status}`);
  const j = await r.json(); return { sha: j.sha, data: JSON.parse(Buffer.from(j.content, 'base64').toString()) };
}
async function ghPut(path, data, sha, message) {
  const r = await fetch(`https://api.github.com/repos/${E.GH_REPO}/contents/${path}`, { method: 'PUT',
    headers: { Authorization: `Bearer ${E.GH_TOKEN}`, Accept: 'application/vnd.github+json' },
    body: JSON.stringify({ message, sha, content: Buffer.from(JSON.stringify(data, null, 1) + '\n').toString('base64') }) });
  if (!r.ok) throw new Error(`GitHub write ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const { data: jobsFile } = await ghGet(JOBS);
const res = await ghGet(RES), results = res.data?.results || {};
const now = Date.now();
const due = (jobsFile?.jobs || []).filter(j => j.id && !results[j.id] && (!j.at || Date.parse(j.at) <= now));
if (!due.length) process.exit(0);

const client = new TelegramClient(new StringSession(E.TG_SESSION), +E.TG_API_ID, E.TG_API_HASH, { connectionRetries: 5 });
client.setLogLevel('error');
await client.connect();
if (!(await client.checkAuthorization())) throw new Error('Telegram session revoked or invalid: run bash tg-setup.sh again');

const sig = m => (m.message || '') + '|' + JSON.stringify((m.buttons || []).map(r => r.map(b => b.text)));
const show = m => ({ dir: m.out ? 'out' : 'in', text: m.message || '', ...(m.buttons ? { buttons: m.buttons.map(r => r.map(b => b.text)) } : {}) });
async function incoming(peer) { return (await client.getMessages(peer, { limit: 8 })).filter(m => !m.out).reverse(); }

async function runJob(job, log) {
  const bot = norm(job.bot);
  if (!allowed.has(bot)) throw new Error(`@${bot} is not in TG_BOTS on the Pi`);
  const peer = await client.getEntity(bot);
  if (!peer.bot) throw new Error(`@${bot} is not a bot`);
  let seen = new Map((await incoming(peer)).map(m => [m.id, sig(m)]));
  const settle = async () => { // wait for the bot's answer: new or edited messages, then 3 s of quiet
    let changedAt = 0;
    for (let t = 0; t < 30; t++) {
      await sleep(1000);
      for (const m of await incoming(peer)) if (seen.get(m.id) !== sig(m)) { seen.set(m.id, sig(m)); log.push(show(m)); changedAt = t; }
      if (changedAt && t - changedAt >= 3) return;
    }
  };
  const last = async withButtons => (await incoming(peer)).reverse().find(m => !withButtons || m.buttons?.length);
  const fill = s => String(s).replace(/\{(\w+)\}/g, (_, k) => { if (job.values?.[k] == null) throw new Error('no value ' + k); return job.values[k]; });
  for (const s of (job.steps || []).slice(0, 40)) {
    if (s.send != null) { const text = fill(s.send); await client.sendMessage(peer, { message: text }); log.push({ dir: 'out', text }); await settle(); }
    else if (s.click != null) {
      const m = await last(true), re = new RegExp(fill(s.click), 'i');
      const b = m?.buttons?.flat().find(b => re.test(b.text));
      if (!b) throw new Error(`no button /${s.click}/ (have: ${(m?.buttons || []).flat().map(b => b.text).join(' · ')})`);
      if (b.url) throw new Error(`button "${b.text}" is a link, not clicked`);
      log.push({ dir: 'click', text: b.text });
      if (b.button instanceof Api.KeyboardButtonRequestPhone) { // GramJS can't click these: send the contact ourselves
        if (s.sharePhone !== true) throw new Error(`button "${b.text}" shares the phone number: the step needs "sharePhone": true`);
        const me = await client.getMe();
        await client.invoke(new Api.messages.SendMedia({ peer, message: '', randomId: generateRandomBigInt(),
          media: new Api.InputMediaContact({ phoneNumber: me.phone, firstName: me.firstName || '', lastName: me.lastName || '', vcard: '' }) }));
      } else await b.click({});
      await settle();
    } else if (s.expect != null) {
      const m = await last(false);
      if (!new RegExp(fill(s.expect), 'i').test(m?.message || '')) throw new Error(`expected /${s.expect}/, bot said: ${(m?.message || '').slice(0, 200)}`);
    } else if (s.wait) await sleep(Math.min(+s.wait, 60) * 1000);
  }
}

for (const job of due) {
  const r = { at: new Date().toISOString(), bot: job.bot, transcript: [] };
  try { await runJob(job, r.transcript); r.ok = true; }
  catch (e) { r.ok = false; r.error = e.message; }
  results[job.id] = r; console.log(r.at, job.id, r.ok ? 'ok' : 'FAILED ' + r.error);
}
await client.disconnect();
const fresh = await ghGet(RES); // re-read: keep anything written meanwhile
await ghPut(RES, { results: { ...(fresh.data?.results || {}), ...results } }, fresh.sha, 'tg: job results');
process.exit(0);
