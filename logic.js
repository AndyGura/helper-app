// Pure, rule-based logic (zero AI tokens). Kept DOM-free so it can be tested in Node.
const Logic = (() => {
  const day = d => d.toISOString().slice(0, 10);
  const localDay = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  function empty() {
    return { shopping: [], tasks: [], routines: [], inbox: [], memos: [], plans: [], log: {}, deleted: {}, timer: null };
  }

  // Agents switched off (status paused/retired): their tagged items (tasks, habits, notes, questions...) are hidden everywhere, kept in the data.
  const offRoles = data => new Set((data.roles || []).filter(r => r.status === 'paused' || r.status === 'retired').map(r => r.id));
  const live = (data, list) => { const off = offRoles(data); return (list || []).filter(x => !x.role || !off.has(x.role)); };

  // Candidates: open one-off tasks + routines whose time window is now and not done today.
  // Appointment = a task at a fixed time (`at: "HH:MM"`, or a clock time in its title): not a «what next» suggestion.
  const isAppointment = t => !!t.at || /(^|[^\d:])([01]?\d|2[0-3]):[0-5]\d(?![\d:])/.test(t.title || '');
  function candidates(data, now = new Date(), all = false) {
    const today = localDay(now), h = now.getHours() + now.getMinutes() / 60, wd = now.getDay();
    const doneToday = doneSet(data, today), plan = all ? null : dayPlan(data, today);
    const late = h >= 22 || h < 4;
    const out = [];
    for (const t of live(data, data.tasks)) {
      if (t.done || (t.from && t.from > today)) continue; // `from`: hidden from "what next" until then
      if (isAppointment(t)) continue; // fixed-time appointment: it happens at its time, never «do it now»
      let s = 10;
      if (target(t)) {
        const d = daysBetween(today, target(t));
        s = d < 0 ? 100 - d * 5 : d === 0 ? 80 : d <= 3 ? 50 - d * 5 : 15;
      }
      if (t.focus) s += 30;
      if (quadrant(t, today) === 2) s += 15; // lift important-not-urgent above trivia
      else if (quadrant(t, today) === 4) s -= 5;
      out.push({ kind: 'task', id: t.id, title: t.title, minutes: t.minutes || 0, score: s, item: t });
    }
    for (const r of live(data, data.routines)) {
      if (plan && !plan.has(r.id)) continue;
      if (doneToday.has(r.id) || !appliesOn(r, today, data) || offOn(data, today, r.id) || coveredAhead(data, r, today)) continue;
      const wk = r.perWeek ? weekCount(data, r, today) : 0;
      if (r.perWeek && wk >= r.perWeek) continue;
      if (r.every && !dueEvery(data, r, today)) continue;
      const from = r.from ?? 0, to = r.to ?? 24;
      const inWin = from <= to ? h >= from && h < to : h >= from || h < to; // supports overnight windows
      if (!inWin) continue;
      const span = (to - from + 24) % 24 || 24, passed = (h - from + 24) % 24;
      out.push({ kind: 'routine', id: r.id, title: r.title, minutes: r.minutes || 0, score: 60 + 30 * passed / span - (r.perWeek ? 25 - 25 * Math.min(1, (r.perWeek - wk) / (7 - (wd + 6) % 7)) : 0), item: r });
    }
    for (const c of out) {
      if (late && c.minutes && c.minutes <= 15) c.score += 15;
      if (late && c.minutes > 45) c.score -= 30;
    }
    return out.sort((a, b) => b.score - a.score);
  }

  // ONE next action; `skipped` = ids the user already declined this session.
  // At night (00:00–05:00) only quick things (≤5 min) that are due now count; otherwise: go to sleep.
  const SLEEP = ['Йди спи, трудяга 😴', 'Йди спи, сова ти така 🦉', 'Йди спи, невгамовний 😄', 'Йди спи, вічний двигун ⚡',
    'Йди спи, непосида 🙃', 'Йди спи, трудоголік ти мій 💤', 'Йди спи, шило ти невгамовне 😜'];
  const isNight = now => now.getHours() < 5;
  function pickNext(data, now = new Date(), skipped = [], all = false) {
    let list = candidates(data, now, all).filter(c => !skipped.includes(c.id));
    if (isNight(now)) {
      const today = localDay(now);
      list = list.filter(c => c.minutes && c.minutes <= 5 && (c.kind === 'routine' || (c.item.due && c.item.due <= today)));
      if (!list.length) return { kind: 'sleep', id: 'sleep', title: SLEEP[Math.floor(Math.random() * SLEEP.length)], minutes: 0 };
    }
    return list[0] || null;
  }

  // Habit log: log[day] = {routineId: ms}; positive = done, negative = un-marked (abs = when). Old array format = done.
  const dayLog = (data, day) => { const v = data.log?.[day]; return Array.isArray(v) ? Object.fromEntries(v.map(id => [id, 1])) : (v || {}); };
  const doneSet = (data, day) => new Set(Object.entries(dayLog(data, day)).filter(([, t]) => t > 0).map(([id]) => id));
  function setRoutine(data, day, id, done, now = Date.now()) {
    data.log[day] = { ...dayLog(data, day), [id]: done ? +now : -now };
  }

  // Time tracked by timers: time[day][routineId] = ms. Routine with `goal` (min/day) is auto-marked when reached.
  // Routine applies on a day (r.days = weekday numbers, 0 = Sunday). Off = excused that day: 'vacation' | 'sick'.
  // Week (Mon–Sun) containing `day`, as day keys up to and including it.
  function weekDays(day) {
    const d0 = new Date(day + 'T12:00:00'), out = [];
    for (let x = new Date(d0); out.unshift(localDay(x)), (x.getDay() + 6) % 7 > 0; x.setDate(x.getDate() - 1));
    return out;
  }
  // N-times-a-week routines: how many times done this week (up to and including `day`).
  const weekCount = (data, r, day) => weekDays(day).filter(k => doneSet(data, k).has(r.id)).length;
  // Every-N-days routines (r.every = N): days since last done before `day` (Infinity if never in 400 days).
  function sinceLast(data, r, day) {
    const x = new Date(day + 'T12:00:00');
    for (let i = 1; i <= 400; i++) { x.setDate(x.getDate() - 1); if (doneSet(data, localDay(x)).has(r.id)) return i; }
    return Infinity;
  }
  // Due every day once N days have passed since last done; a miss doesn't buy a break, it keeps nagging.
  const dueEvery = (data, r, day) => sinceLast(data, r, day) >= r.every;
  // "Never miss twice" streak: scheduled days counted back from today (today counts only if done),
  // a single miss is forgiven, two scheduled misses in a row end the streak.
  function streak(data, r, today = localDay()) {
    if (r.perWeek || r.every) return 0;
    let n = 0, miss = 0, x = new Date(today + 'T12:00:00');
    for (let i = 0; i < 400; i++, x.setDate(x.getDate() - 1)) {
      const k = localDay(x);
      if (!appliesOn(r, k, data) || offOn(data, k, r.id)) continue;
      const done = doneSet(data, k).has(r.id) || coveredAhead(data, r, k);
      if (done) { n++; miss = 0; } else if (k !== today) { if (++miss >= 2) break; }
    }
    return n;
  }
  const appliesOn = (r, day, data) => (!r.days || r.days.includes(new Date(day + 'T12:00:00').getDay())) && (!r.kidsWeek || !data || isKidsWeek(data, day));
  // Alternating weeks when the user is in charge of the kids: prefs.kidsWeekStart = a Monday of such a week.
  function isKidsWeek(data, day) {
    const s = data.prefs?.kidsWeekStart; if (!s) return false;
    const mon = weekDays(day)[0], w = Math.round((Date.parse(mon) - Date.parse(s)) / (7 * 864e5));
    return ((w % 2) + 2) % 2 === 0;
  }
  // Daily cap of planned habits (work / kids transport = `fixed`, outside the cap). Fewer on kids weeks.
  function dailyCap(data, day) {
    const wd = new Date(day + 'T12:00:00').getDay(), c = data.prefs?.caps || {};
    return wd === 0 || wd === 6 ? (c.weekend ?? 5) : isKidsWeek(data, day) ? (c.kids ?? 3) : (c.weekday ?? 4);
  }
  // Habits that could be done on `day` at all.
  function eligible(data, r, day) {
    if (r.role && offRoles(data).has(r.role)) return false;
    const done = doneSet(data, day).has(r.id);
    if (done) return true;
    if (!appliesOn(r, day, data) || offOn(data, day, r.id) || coveredAhead(data, r, day)) return false;
    if (r.perWeek && weekCount(data, r, day) >= r.perWeek) return false;
    if (r.every && !dueEvery(data, r, day)) return false;
    return true;
  }
  // Small stable hash so equal-priority habits rotate fairly between days.
  const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  // Today's plan: fixed items + everything already done + priority 1 (must) + best of the rest up to the cap.
  function dayPlan(data, day) {
    const cap = dailyCap(data, day), ds = doneSet(data, day), wd = new Date(day + 'T12:00:00').getDay();
    const el = data.routines.filter(r => eligible(data, r, day));
    const urgency = r => r.perWeek ? (r.perWeek - weekCount(data, r, day)) / (7 - (wd + 6) % 7) : r.every ? 0.6 : 0.5;
    // Overdue habits climb: late (4+ days) jumps ahead of normal ones within the cap; the single most overdue
    // very-late one (perWeek pace lost, 2x `every`, or 7+ days) breaks through the cap. Never-done habits don't escalate. Fixed-weekday habits don't either.
    const pr = r => { const b = r.prio || 2, s = sinceLast(data, r, day); if (b === 1 || r.days || s === Infinity) return b;
      if (urgency(r) >= 1 || s >= (r.every ? r.every * 2 : 7)) return 1.2;
      return s >= Math.max(4, r.every || 0) ? Math.max(1.5, b - 1) : b; };
    const rest = el.filter(r => !r.fixed && r.kind !== 'meal').sort((a, b) => (ds.has(b.id) - ds.has(a.id)) || (pr(a) - pr(b)) || (urgency(b) - urgency(a)) || (hash(a.id + day) - hash(b.id + day)));
    const plan = new Set(el.filter(r => r.fixed || r.kind === 'meal').map(r => r.id)); // meals never compete with the habit cap
    let n = 0, burst = false;
    for (const r of rest) { const p = pr(r), br = p === 1.2 && !burst;
      if (p === 1) { plan.add(r.id); continue; } // must-do: outside the cap
      if (ds.has(r.id) || br || n < cap) { plan.add(r.id); n++; if (br) burst = true; } }
    return plan;
  }
  // Done ahead: doing a scheduled routine on a non-scheduled day covers its next missed scheduled day
  // in the same week (Mon–Sun). Walk the week chronologically, carrying credits.
  function coveredAhead(data, r, day) {
    if (!r.days) return false;
    const d0 = new Date(day + 'T12:00:00'), mon = new Date(d0); mon.setDate(d0.getDate() - (d0.getDay() + 6) % 7);
    let credit = 0;
    for (let x = new Date(mon); ; x.setDate(x.getDate() + 1)) {
      const k = localDay(x), sched = appliesOn(r, k, data), done = doneSet(data, k).has(r.id);
      if (k === day) return sched && !done && credit > 0;
      if (!sched && done) credit++;
      else if (sched && !done && credit > 0) credit--;
    }
  }
  const offOn = (data, day, id) => data.off?.[day]?.[id]?.s || '';
  function setOff(data, day, id, status) {
    const d = ((data.off = data.off || {})[day] = data.off[day] || {});
    d[id] = { s: status, u: Date.now() };
  }

  function addTime(data, day, id, ms) {
    const d = ((data.time = data.time || {})[day] = data.time[day] || {});
    d[id] = (d[id] || 0) + ms;
    const r = data.routines.find(x => x.id === id);
    if (r?.goal && d[id] >= r.goal * 6e4 && !doneSet(data, day).has(id)) setRoutine(data, day, id, true);
  }
  const timeOn = (data, day, id) => data.time?.[day]?.[id] || 0;

  // Payment tasks («Оплатити…», «Сплатити…», or `pay: true`): when done they show «✓ оплачено» with the date and sum (`paid`).
  const isPayment = t => !!t.pay || /(^|\s)(о|с|за|до)платити/i.test(t.title || '');
  // {date, sum?, cur?} of a done payment task; date falls back to the day it was marked done.
  const paidOf = t => t.done && isPayment(t) ? { ...(t.paid || {}), date: t.paid?.date || (t.doneAt ? localDay(new Date(t.doneAt)) : null) } : null;
  // Last paid copy of a monthly series (shown on the next month's open task).
  const seriesOf = t => t.series || t.id.replace(/_\d{6}$/, '');
  const lastPaid = (data, t) => { const s = seriesOf(t);
    return live(data, data.tasks).filter(x => x !== t && seriesOf(x) === s && paidOf(x)?.date).map(paidOf).sort((a, b) => a.date < b.date ? 1 : -1)[0] || null; };
  // Covey matrix. Importance `imp` is set by the agents from the user's goals (user corrects it; missing = important);
  // urgency: overdue or due within URGENT_DAYS of `day`, or from the soft deadline `soft` on (tasks that need preparation:
  // gifts, orders, bookings, documents get `soft` = the date to have it done by, `due` = the real deadline). 1 = urgent+important,
  // 2 = important not urgent (the zone to live in), 3 = urgent not important, 4 = neither.
  const URGENT_DAYS = 2;
  const isImportant = t => t.imp !== false;
  const isUrgent = (t, day) => (!!t.soft && day >= t.soft) || (!!t.due && daysBetween(day, t.due) <= URGENT_DAYS);
  // Date that drives sorting and "what next": the soft deadline when set, else the deadline.
  const target = t => t.soft && (!t.due || t.soft < t.due) ? t.soft : t.due;
  const quadrant = (t, day = localDay()) => (isUrgent(t, day) ? 1 : 2) + (isImportant(t) ? 0 : 2);
  // Points for done tasks: important-not-urgent pays most, nothing is ever taken away.
  const Q_POINTS = { 1: 2, 2: 3, 3: 1, 4: 1 };
  const doneDay = t => t.done && t.doneAt ? localDay(new Date(t.doneAt)) : null;
  function weekScore(data, day = localDay()) {
    const days = new Set(weekDays(day)), done = live(data, data.tasks).filter(t => days.has(doneDay(t)));
    const qs = done.map(t => quadrant(t, doneDay(t))), pts = qs.reduce((a, q) => a + Q_POINTS[q], 0);
    return { pts, n: qs.length, q2: qs.filter(q => q === 2).length, by: [1, 2, 3, 4].map(q => qs.filter(x => x === q).length) };
  }
  function markDone(data, c, now = new Date()) {
    if (c.kind === 'task') {
      const t = data.tasks.find(x => x.id === c.id);
      if (t) { t.done = true; t.doneAt = now.toISOString(); t.u = +now; }
    } else {
      const k = localDay(now);
      setRoutine(data, k, c.id, true, now);
    }
  }

  // Bought items disappear a week after being checked off.
  function pruneShopping(data, now = new Date()) {
    for (const i of data.shopping) if (i.done && now - Date.parse(i.doneAt) >= 7 * 864e5) remove(data, 'shopping', i.id, now);
  }

  // ---- Sync merge: items carry `u` (ms of last change); deletions are tombstones in `deleted`. ----
  const COLLECTIONS = ['shopping', 'tasks', 'routines', 'inbox', 'memos', 'checkins', 'questions', 'plans', 'trips', 'visits', 'answers', 'budgets', 'roles', 'docs']; // inbox: notes from the coach; memos: facts to remember
  const touch = (item, now = Date.now()) => { item.u = +now; return item; };
  function remove(data, coll, id, now = Date.now()) {
    data[coll] = data[coll].filter(x => x.id !== id);
    (data.deleted = data.deleted || {})[id] = +now;
  }
  function merge(local, remote, now = Date.now()) {
    const out = { ...local, deleted: { ...(remote.deleted || {}) } };
    for (const [id, t] of Object.entries(local.deleted || {})) out.deleted[id] = Math.max(t, out.deleted[id] || 0);
    for (const [id, t] of Object.entries(out.deleted)) if (now - t > 60 * 864e5) delete out.deleted[id];
    // Unknown keys survive (an older app version must not drop data added by agents or a newer version):
    // any array of {id} objects is merged like a collection, other remote-only keys are kept as they are.
    const isColl = v => Array.isArray(v) && v.length && v.every(x => x && typeof x === 'object' && 'id' in x);
    const extra = [...new Set([...Object.keys(remote), ...Object.keys(local)])].filter(k => !COLLECTIONS.includes(k) && (isColl(remote[k]) || isColl(local[k])));
    for (const k of Object.keys(remote)) if (!(k in out) && !extra.includes(k)) out[k] = remote[k];
    for (const c of [...COLLECTIONS, ...extra]) {
      const m = new Map();
      for (const it of [...(remote[c] || []), ...(local[c] || [])]) {
        const prev = m.get(it.id);
        if (!prev || (it.u || 0) >= (prev.u || 0)) m.set(it.id, it);
      }
      out[c] = [...m.values()].filter(it => !(out.deleted[it.id] >= (it.u || 0)));
    }
    out.log = {};
    for (const src of [remote, local]) for (const d of Object.keys(src.log || {})) {
      const day = (out.log[d] = out.log[d] || {});
      for (const [id, t] of Object.entries(dayLog(src, d))) if (Math.abs(t) >= Math.abs(day[id] || 0)) day[id] = t;
    }
    out.time = { ...(remote.time || {}) };
    for (const [d, m] of Object.entries(local.time || {})) {
      const day = (out.time[d] = { ...(out.time[d] || {}) });
      for (const [id, ms] of Object.entries(m)) day[id] = Math.max(ms, day[id] || 0);
    }
    out.off = JSON.parse(JSON.stringify(remote.off || {}));
    for (const [d, m] of Object.entries(local.off || {})) {
      const day = (out.off[d] = out.off[d] || {});
      for (const [id, v] of Object.entries(m)) if (!day[id] || v.u >= day[id].u) day[id] = v;
    }
    const lp = local.prefs, rp = remote.prefs;
    if (lp || rp) out.prefs = (lp?.u || 0) >= (rp?.u || 0) ? lp : rp;
    const lu = local.push, ru = remote.push; // push subscription: newest device wins
    if (lu || ru) out.push = (lu?.u || 0) >= (ru?.u || 0) ? lu : ru;
    return out;
  }

  // Long-term plan (e.g. exam prep): current stage = first whose `to` >= day (stage 1 before the start).
  // Stage items {t, days?, to?} filter by weekday / last day, so the day plan shows only today's home work.
  function planNow(p, day) {
    const st = p.stages || [], i = Math.max(0, st.findIndex(s => s.to >= day)), s = st.findIndex(s => s.to >= day) < 0 ? null : st[i];
    const wd = new Date(day + 'T12:00:00').getDay();
    return { i, stage: s, items: s ? (s.home || []).filter(x => (!x.days || x.days.includes(wd)) && (!x.to || day <= x.to) && (!x.from || day >= x.from)) : [] };
  }
  // Monthly tasks: t.monthly = day of month (1–31, clamped to month length), t.months = interval (default 1, 3 = quarterly).
  // When one is done, the next copy appears, due on that day; suggested from `lead` days before (default 0 = from that day).
  // Until done it stays overdue, so the morning push and the home screen keep reminding daily. Deterministic id → no duplicates across devices.
  // First date with that day-of-month strictly after `after` (YYYY-MM-DD), stepping `step` months (3 = quarterly).
  function monthlyDue(dom, after, step = 1) {
    let [y, m] = after.split('-').map(Number);
    for (;;) { const k = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(dom, new Date(y, m, 0).getDate())).padStart(2, '0')}`;
      if (k > after) return k; m += step; while (m > 12) { m -= 12; y++; } }
  }
  function rollMonthly(data, now = Date.now()) {
    for (const t of [...data.tasks]) {
      if (!t.monthly || !t.done || t.next) continue;
      const base = t.due || new Date(t.doneAt || now).toISOString().slice(0, 10), due = monthlyDue(t.monthly, base, t.months || 1);
      const series = t.series || t.id, nid = `${series}_${due.slice(0, 7).replace('-', '')}`;
      const from = localDay(new Date(Date.parse(due + 'T12:00:00') - (t.lead || 0) * 864e5));
      if (!data.tasks.some(x => x.id === nid) && !data.deleted?.[nid])
        data.tasks.push({ ...t, id: nid, series, due, from, done: false, doneAt: undefined, next: undefined, paid: undefined, u: +now });
      t.next = nid; t.u = +now;
    }
  }
  // Energy guessed from what was done (when the user wrote no check-in): planned habits done + optional, non-trivial tasks
  // (no deadline that day, or done ahead; 15+ min, or unknown length counts half). 1–5, null when nothing to go on.
  function energyGuess(data, day) {
    const plan = dayPlan(data, day), ds = doneSet(data, day), act = data.routines.filter(r => plan.has(r.id) && !r.fixed);
    const frac = act.length ? act.filter(r => ds.has(r.id)).length / act.length : 0;
    const tasks = (data.tasks || []).filter(t => t.done && t.doneAt && localDay(new Date(t.doneAt)) === day);
    const big = tasks.reduce((a, t) => a + ((t.minutes || 0) >= 15 ? 1 : t.minutes ? 0.3 : 0.5) * (!t.due || t.due > day ? 1.5 : 1), 0);
    if (!ds.size && !tasks.length) return null;
    return Math.max(1, Math.min(5, Math.round(1 + frac * 2 + Math.min(2, big))));
  }
  const id = () => Math.random().toString(36).slice(2, 10);
  // "Помічено": up to 2 short rule-based observations for the home screen (zero tokens).
  // Overdue / due-soon tasks, a must-do habit missed 3 scheduled days in a row, a good streak worth praising.
  function noticed(data, now = new Date()) {
    const today = localDay(now), out = [];
    const open = live(data, data.tasks).filter(t => !t.done && t.due);
    const over = open.filter(t => t.due < today);
    if (over.length) out.push({ id: 'over', text: `Прострочено: «${over[0].title}»${over.length > 1 ? ` і ще ${over.length - 1}` : ''}. Може, закрити або перенести?` });
    const soon = open.filter(t => t.due >= today && daysBetween(today, t.due) <= 2).sort((a, b) => a.due < b.due ? -1 : 1)[0];
    if (soon) { const d = daysBetween(today, soon.due); out.push({ id: 'soon', text: `${d === 0 ? 'Сьогодні' : d === 1 ? 'Завтра' : 'Післязавтра'} дедлайн: «${soon.title}».` }); }
    // Days before the habit existed (created, else last edit) never count as missed.
    const missed = r => { let n = 0; const x = new Date(today + 'T12:00:00'), born = (r.created || r.u) ? localDay(new Date(r.created || r.u)) : '';
      for (let i = 0; i < 14 && n < 3; i++) { x.setDate(x.getDate() - 1); const k = localDay(x);
        if (k < born) break;
        if (!appliesOn(r, k, data) || offOn(data, k, r.id)) continue; if (doneSet(data, k).has(r.id) || coveredAhead(data, r, k)) return 0; n++; }
      return n; };
    const routines = live(data, data.routines).filter(r => !r.fixed && !r.perWeek && !r.every);
    // Only nag about habits scheduled today (no weekday habits on weekends).
    const todays = routines.filter(r => appliesOn(r, today, data) && !offOn(data, today, r.id));
    const m = todays.find(r => (r.prio || 2) === 1 && missed(r) >= 3) || todays.find(r => missed(r) >= 3 && r.prio !== 3);
    if (m) out.push({ id: 'miss:' + m.id, text: `«${m.title}» не було 3 дні. ${m.minutes ? 'Хоч 5 хвилин сьогодні?' : 'Спробуєш сьогодні?'}` });
    const best = routines.map(r => [r, streak(data, r, today)]).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1])[0];
    if (best) out.push({ id: 'streak:' + best[0].id, text: `«${best[0].title}»: ${best[1]} днів поспіль 💪` });
    return out.slice(0, 2);
  }

  return { isAppointment, target, quadrant, isImportant, isUrgent, Q_POINTS, weekScore, isPayment, paidOf, lastPaid, offRoles, live, energyGuess, monthlyDue, rollMonthly, planNow, weekDays, noticed, isKidsWeek, dailyCap, dayPlan, weekCount, sinceLast, dueEvery, streak, coveredAhead, appliesOn, offOn, setOff, addTime, timeOn, doneSet, setRoutine, empty, candidates, pickNext, markDone, pruneShopping, localDay, id, touch, remove, merge, COLLECTIONS };
})();
if (typeof module !== 'undefined') module.exports = Logic;
