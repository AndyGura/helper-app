// Encrypted local vault: AES-GCM key derived from the app PIN (PBKDF2).
// Nothing is stored unencrypted. Every 5th wrong PIN locks the PIN pad for a growing time (as phones do),
// the 50th wipes the vault. The counter and the lock survive reloads (localStorage).
const Vault = (() => {
  const KEY = 'helper.vault', TRIES = 'helper.tries', LOCK = 'helper.lock', MAX_TRIES = 50, LOCK_EVERY = 5;
  const LOCK_MIN = [1, 5, 15, 60, 180, 480]; // after 5, 10, 15, 20, 25, 30+ wrong PINs
  const enc = new TextEncoder(), dec = new TextDecoder();
  // Chunked: spreading a large array into fromCharCode throws on iOS (JavaScriptCore caps arguments at 65536),
  // so once the vault grew past 64 KB every save failed there.
  const b64 = u => { const a = new Uint8Array(u); let s = ''; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, i + 8192)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  let key = null, salt = null;

  async function derive(pin, s) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: 310000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const exists = () => !!localStorage.getItem(KEY);
  const triesLeft = () => MAX_TRIES - (+localStorage.getItem(TRIES) || 0);
  // Ms until the PIN pad unlocks (0 = open). A clock set back restarts the wait instead of skipping it.
  function lockedFor(now = Date.now()) {
    let l; try { l = JSON.parse(localStorage.getItem(LOCK)); } catch { l = null; }
    if (!l) return 0;
    if (now < l.at) { l.at = now; localStorage.setItem(LOCK, JSON.stringify(l)); }
    const left = l.at + l.ms - now;
    if (left <= 0) { localStorage.removeItem(LOCK); return 0; }
    return left;
  }
  const reset = () => { localStorage.removeItem(TRIES); localStorage.removeItem(LOCK); };
  function wipe() { localStorage.removeItem(KEY); reset(); key = null; }

  async function save(data) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data)));
    localStorage.setItem(KEY, JSON.stringify({ salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
  }
  async function create(pin, data) {
    salt = crypto.getRandomValues(new Uint8Array(16));
    key = await derive(pin, salt);
    await save(data);
    reset();
  }
  // Returns data, or null on wrong PIN or while locked (vault wiped after MAX_TRIES).
  async function open(pin) {
    if (lockedFor()) return null;
    const v = JSON.parse(localStorage.getItem(KEY));
    salt = unb64(v.salt);
    const k = await derive(pin, salt);
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(v.iv) }, k, unb64(v.ct));
      key = k; reset();
      return JSON.parse(dec.decode(pt));
    } catch {
      const n = (+localStorage.getItem(TRIES) || 0) + 1;
      if (n >= MAX_TRIES) wipe();
      else {
        localStorage.setItem(TRIES, n);
        if (n % LOCK_EVERY === 0) localStorage.setItem(LOCK, JSON.stringify({ at: Date.now(), ms: LOCK_MIN[Math.min(n / LOCK_EVERY, LOCK_MIN.length) - 1] * 60000 }));
      }
      return null;
    }
  }
  const lock = () => { key = null; };
  return { exists, triesLeft, lockedFor, wipe, create, open, save, lock };
})();
