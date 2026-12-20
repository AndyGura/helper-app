// One-time login of the user's own Telegram account on this machine (run via: bash tg-setup.sh).
// Asks api_id / api_hash (my.telegram.org → API development tools), the phone, the login code and the 2FA password,
// then saves TG_API_ID, TG_API_HASH, TG_SESSION and TG_BOTS (the only chats tg-jobs.mjs may talk to) into the env file.
// Nothing is printed or sent anywhere else. Revoke any time: Telegram → Settings → Devices → this session.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
const ENV = homedir() + '/.helper-push.env';
let rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, ok = a => !!a, bad = 'Empty, try again.') => { // asks until the answer passes the check
  for (;;) { const a = (await rl.question(q)).trim(); if (ok(a)) return a; console.log(bad); }
};
const hidden = async q => { // the prompt on its own line, then a second interface whose echo goes nowhere
  console.log(q); rl.close();
  const r = createInterface({ input: process.stdin, output: new Writable({ write: (c, e, cb) => cb() }), terminal: true });
  const a = await r.question(''); r.close(); console.log('');
  rl = createInterface({ input: process.stdin, output: process.stdout }); return a.trim();
};
console.log('Telegram login for the helper. Nothing is saved until the end: Ctrl+C and run again to start over.\n');
const apiId = +(await ask('1/3 api_id (digits) from my.telegram.org → API development tools: ', a => /^\d{4,}$/.test(a), 'Digits only, try again.'));
const apiHash = await ask('2/3 api_hash (32 letters/digits) from the same page: ', a => /^[0-9a-f]{32}$/i.test(a), 'Should be 32 characters 0-9 a-f, try again.');
const bots = (await ask('3/3 Bots the helper may talk to, space separated (e.g. @some_bot @other_bot): ',
  a => a.split(/[\s,]+/).every(b => /^@?\w{5,}$/.test(b)), 'Bot usernames like @some_bot, try again.'))
  .split(/[\s,]+/).map(b => '@' + b.replace(/^@/, '')).join(' ');
console.log('\nNow the Telegram login itself.');
const client = new TelegramClient(new StringSession(''), apiId, apiHash, { connectionRetries: 5 });
client.setLogLevel('error');
await client.start({
  phoneNumber: async () => ask('Phone number with country code (+...): ', a => /^\+?\d{7,15}$/.test(a.replace(/[\s-]/g, '')), 'Like +123456789, try again.'),
  phoneCode: async () => ask('Login code Telegram just sent to your Telegram app: '),
  password: async hint => hidden(`Two-step verification password${hint ? ` (hint: ${hint})` : ''}. Typing is not shown, press Enter when done:`),
  onError: e => console.error('Login error:', e.message),
});
const me = await client.getMe();
const session = client.session.save();
await client.disconnect(); rl.close();
let env = ''; try { env = readFileSync(ENV, 'utf8'); } catch {}
env = env.split('\n').filter(l => l && !/^(TG_API_ID|TG_API_HASH|TG_SESSION|TG_BOTS)=/.test(l)).join('\n');
env += `\nTG_API_ID=${apiId}\nTG_API_HASH=${apiHash}\nTG_SESSION=${session}\nTG_BOTS=${bots}\n`;
writeFileSync(ENV, env.replace(/^\n/, ''), { mode: 0o600 }); chmodSync(ENV, 0o600);
console.log(`Logged in as ${me.firstName || ''} (session saved only in ${ENV}). Allowed bots: ${bots}`);
process.exit(0);
