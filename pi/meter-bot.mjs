// Telegram bot for monthly meter photos. Zero AI tokens, no dependencies (Node 18+ fetch), no open ports (polling).
// It talks only to the owner's chat (TG_CHAT_ID, saved by meter-setup.sh); every other chat is ignored.
//   node meter-bot.mjs        poll: save new photos to the data repo, reply "saved" (cron, every 5 min)
//   node meter-bot.mjs ask    send the monthly request (cron, on METER_DAY)
//   node meter-bot.mjs chat   print the chat id of the last /start (used by meter-setup.sh)
// Env: TG_TOKEN, TG_CHAT_ID, GH_TOKEN (Contents: Read and write on the data repo), GH_REPO (owner/repo),
//      METERS_DIR (default home/meters; photos go to <dir>/<YYYY-MM>/), TZ_NAME (optional), TG_ASK_TEXT (optional).
// The bot token lives only in the env file on this machine.
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
const E = process.env, cmd = process.argv[2] || 'poll', DIR = (E.METERS_DIR || 'home/meters').replace(/\/$/, '');
const STATE = homedir() + '/.helper-meter-bot.json';
if (!E.TG_TOKEN) throw new Error('TG_TOKEN missing in the env file');
const ASK = E.TG_ASK_TEXT || 'Час показників 📸 Сфотографуй, будь ласка, лічильники (світло, вода, газ) і надішли фото сюди.';

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${E.TG_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`telegram ${method} ${r.status}: ${j.description || ''}`);
  return j.result;
}
const say = text => tg('sendMessage', { chat_id: E.TG_CHAT_ID, text });
const state = () => { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return { offset: 0 }; } };
const parts = (d = new Date()) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: E.TZ_NAME || undefined,
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  .formatToParts(d).map(p => [p.type, p.value]));

async function ghPut(path, buf, message) {
  const r = await fetch(`https://api.github.com/repos/${E.GH_REPO}/contents/${path}`, { method: 'PUT',
    headers: { Authorization: `Bearer ${E.GH_TOKEN}`, Accept: 'application/vnd.github+json' },
    body: JSON.stringify({ message, content: buf.toString('base64') }) });
  if (!r.ok) throw new Error(`GitHub write ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

if (cmd === 'chat') {
  const ups = await tg('getUpdates', { timeout: 0 });
  const m = ups.map(u => u.message).filter(Boolean).reverse().find(m => m.chat?.type === 'private');
  if (!m) { console.error('No message yet: send /start to the bot and run again.'); process.exit(1); }
  console.log(m.chat.id);
} else if (cmd === 'ask') {
  if (!E.TG_CHAT_ID) throw new Error('TG_CHAT_ID missing: run meter-setup.sh');
  await say(ASK); console.log(new Date().toISOString(), 'asked');
} else {
  if (!E.TG_CHAT_ID || !E.GH_REPO || !E.GH_TOKEN) throw new Error('TG_CHAT_ID / GH_REPO / GH_TOKEN missing in the env file');
  const st = state(); let saved = 0, n = 0;
  const ups = await tg('getUpdates', { offset: st.offset, timeout: 0, allowed_updates: ['message'] });
  for (const u of ups) {
    const m = u.message;
    if (m && String(m.chat?.id) === String(E.TG_CHAT_ID)) {
      const doc = m.document && /^image\//.test(m.document.mime_type || '') ? m.document : null;
      const ph = m.photo?.length ? m.photo[m.photo.length - 1] : doc; // biggest size, or an image sent as a file
      if (ph) {
        const f = await tg('getFile', { file_id: ph.file_id });
        const r = await fetch(`https://api.telegram.org/file/bot${E.TG_TOKEN}/${f.file_path}`);
        if (!r.ok) throw new Error('telegram file ' + r.status);
        const p = parts(new Date(m.date * 1e3)), ext = (f.file_path.match(/\.(\w+)$/) || [, 'jpg'])[1].toLowerCase();
        const name = `${DIR}/${p.year}-${p.month}/${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}-${++n}.${ext}`;
        await ghPut(name, Buffer.from(await r.arrayBuffer()), 'meters: photo from Telegram' + (m.caption ? ` (${m.caption.slice(0, 60)})` : ''));
        saved++; console.log(new Date().toISOString(), 'saved', name);
      } else if (m.text && m.text !== '/start') {
        await say('Я приймаю тільки фото лічильників 📸');
      }
    }
    st.offset = u.update_id + 1; writeFileSync(STATE, JSON.stringify(st)); // after each update: a failure retries only the rest
  }
  if (saved) await say(`Збережено фото: ${saved} ✓ Дякую!`);
}
