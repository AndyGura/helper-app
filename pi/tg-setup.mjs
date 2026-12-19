// One-time login of the user's own Telegram account on this machine (run via: bash tg-setup.sh).
// Asks api_id / api_hash (my.telegram.org → API development tools), the phone, the login code and the 2FA password,
// then saves TG_API_ID, TG_API_HASH, TG_SESSION and TG_BOTS (the only chats tg-jobs.mjs may talk to) into the env file.
// Nothing is printed or sent anywhere else. Revoke any time: Telegram → Settings → Devices → this session.
import { createInterface } from 'node:readline/promises';
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
const ENV = homedir() + '/.helper-push.env';
const rl = createInterface({ input: process.stdin, output: process.stdout });
const hidden = async q => { rl.output.write(q); rl._writeToOutput = () => {}; const a = await rl.question(''); rl._writeToOutput = s => rl.output.write(s); rl.output.write('\n'); return a.trim(); };
const apiId = +(await rl.question('api_id (digits, from my.telegram.org): ')).trim();
const apiHash = await hidden('api_hash (hidden): ');
const bots = (await rl.question('Bots it may talk to, space separated (e.g. @some_bot @other_bot): ')).trim();
const client = new TelegramClient(new StringSession(''), apiId, apiHash, { connectionRetries: 5 });
client.setLogLevel('error');
await client.start({
  phoneNumber: async () => (await rl.question('Phone number (+380...): ')).trim(),
  phoneCode: async () => (await rl.question('Login code Telegram just sent you: ')).trim(),
  password: async () => hidden('2FA password (hidden, Enter if none): '),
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
