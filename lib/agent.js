// The agent brain: CREATE -> (sleep) -> WAKE -> ACT -> DECIDE -> RESCHEDULE | TERMINATE
const crypto = require('crypto');
const store = require('./store');
const scheduler = require('./scheduler');
const { understand } = require('./understand');

const MAX_HOP_MS = Number(process.env.MAX_HOP_DAYS || 7) * 864e5; // QStash max delay safety
const GRACE_MS = Number(process.env.GRACE_SECONDS || 120) * 1000;
const MAX_ATTEMPTS = 3;
const iso = (d) => new Date(d).toISOString();
const log = (s, level, msg, extra) => {
  s.history.push({ at: iso(Date.now()), level, msg, ...(extra || {}) });
  if (s.history.length > 100) s.history.shift();
  console.log(`[agent ${s.id}] ${level}: ${msg}`);
};

// ---------- 1+2. UNDERSTAND + SCHEDULE ----------
async function create(objective, opts = {}) {
  const now = new Date();
  const plan = understand(objective, now);
  const s = {
    id: crypto.randomBytes(4).toString('hex'),
    objective,
    status: 'sleeping',
    plan,
    wakeCount: 0,
    seq: 0,
    nextWake: plan.firstWake,    // the real target time
    scheduledFor: null,          // the time we actually armed (<= nextWake; hops if far away)
    scheduler: null,
    createdAt: iso(now),
    history: [],
  };
  log(s, 'info', `Understood objective -> ${plan.kind}${plan.missed ? ' (MISSED target, catch-up)' : ''}; first wake ${plan.firstWake}`, { plan });
  plan.notes.forEach((n) => log(s, 'warn', n));
  await armNext(s);
  await store.save(s);
  return s;
}

// Arm the next wake-up (clamped to MAX_HOP so far-future targets use checkpoint hops).
async function armNext(s) {
  const target = new Date(s.nextWake).getTime();
  const hop = Math.min(target, Date.now() + MAX_HOP_MS);
  s.seq += 1;
  s.scheduledFor = iso(hop);
  s.scheduler = await scheduler.arm(s.id, s.seq, new Date(hop));
  s.status = 'sleeping';
  log(s, 'info', `Sleeping. Armed ${s.scheduler.provider} for ${s.scheduledFor}` + (hop < target ? ` (checkpoint hop; real target ${s.nextWake})` : ''));
}

// ---------- the "work" the agent does each time it wakes ----------
async function doWork(s, ctx) {
  const payload = { agent: s.id, objective: s.objective, wakeNumber: s.wakeCount + 1, firedAt: iso(Date.now()), ...ctx };
  if (process.env.WAKE_WEBHOOK_URL) {
    const r = await fetch(process.env.WAKE_WEBHOOK_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error(`webhook responded ${r.status}`);
    return `webhook delivered (${r.status})`;
  }
  return `executed wake-up logic: "${s.objective}"`;
}

// ---------- 3->6. WAKE, DECIDE, REPEAT/TERMINATE ----------
async function wake(id, { seq, source = 'scheduler', force = false } = {}) {
  const s = await store.get(id);
  if (!s) return { ok: false, reason: 'unknown agent' };
  if (s.status === 'done') return { ok: true, ignored: 'already terminated' };
  if (!force && seq != null && Number(seq) !== s.seq) return { ok: true, ignored: `stale seq ${seq} (current ${s.seq})` };

  if (!(await store.lock(id))) return { ok: true, ignored: 'another wake in progress' };
  try {
    scheduler.cleanupLocal(id, s.seq);
    const now = Date.now();
    const target = new Date(s.nextWake).getTime();

    // Checkpoint hop (target is further away than one hop): just re-arm and go back to sleep.
    if (now < target - 2000 && s.scheduledFor && new Date(s.scheduledFor).getTime() < target) {
      log(s, 'info', `Checkpoint wake (source=${source}); real target still ${s.nextWake}. Re-sleeping.`);
      await armNext(s); await store.save(s);
      return { ok: true, checkpoint: true, nextWake: s.nextWake };
    }

    const lateMs = Math.max(0, now - target);
    const late = lateMs > GRACE_MS;
    s.status = 'running';
    await store.save(s); // persisted BEFORE work: a crash mid-run is visible to the watchdog

    // ACT (with retries)
    let result, error;
    for (let a = 1; a <= MAX_ATTEMPTS; a++) {
      try { result = await doWork(s, { source, late, lateSeconds: Math.round(lateMs / 1000), missed: !!s.plan.missed && s.wakeCount === 0 }); error = null; break; }
      catch (e) { error = e; log(s, 'error', `attempt ${a}/${MAX_ATTEMPTS} failed: ${e.message}`); await new Promise((r) => setTimeout(r, 500 * 2 ** (a - 1))); }
    }
    s.wakeCount += 1;
    s.lastWakeAt = iso(now);
    log(s, error ? 'error' : 'info',
      `WOKE #${s.wakeCount} via ${source}${late ? ` — LATE by ${Math.round(lateMs / 1000)}s (missed activation recovered)` : ''}${s.plan.missed && s.wakeCount === 1 ? ' — catch-up for missed target' : ''}. ${error ? 'FAILED: ' + error.message : result}`,
      { wake: s.wakeCount, lateSeconds: Math.round(lateMs / 1000) });

    // DECIDE: is another wake-up necessary?
    const next = decideNext(s, target, now);
    if (!next) {
      s.status = 'done'; s.scheduledFor = null; s.nextWake = null; s.finishedAt = iso(Date.now());
      log(s, 'info', 'Objective complete. No further wake-up needed -> TERMINATED.');
    } else {
      s.nextWake = iso(next.at);
      if (next.skipped) log(s, 'warn', `Skipped ${next.skipped} missed occurrence(s) to avoid a burst; continuing on schedule.`);
      log(s, 'info', `Decided: another wake-up needed at ${s.nextWake} (${next.reason}).`);
      await armNext(s);
    }
    await store.save(s);
    return { ok: true, status: s.status, nextWake: s.nextWake, wakeCount: s.wakeCount };
  } finally { await store.unlock(id); }
}

// Autonomous decision. Anchored to the original grid (no drift); skips missed slots instead of bursting.
function decideNext(s, target, now) {
  const p = s.plan;
  if (p.kind !== 'recurring') return null;
  if (p.maxWakes && s.wakeCount >= p.maxWakes) return null;
  let at = target + p.everyMs, skipped = 0;
  if (p.missed && s.wakeCount === 1) at = now + p.everyMs;
  while (at <= now) { at += p.everyMs; skipped++; }
  if (p.until && at > new Date(p.until).getTime()) return null;
  if (p.maxWakes && s.wakeCount + skipped >= p.maxWakes && skipped) return { at, skipped, reason: 'grid realigned' };
  return { at, skipped, reason: `recurring every ${Math.round(p.everyMs / 1000)}s` + (p.maxWakes ? `, ${p.maxWakes - s.wakeCount} left` : '') };
}

// ---------- failure + missed-activation safety net (called by Vercel Cron / `cli.js watchdog`) ----------
async function watchdog() {
  const out = [];
  for (const s of await store.list()) {
    const stuckRunning = s.status === 'running' && Date.now() - new Date(s.updatedAt).getTime() > 5 * 60000;
    const overdue = s.status === 'sleeping' && s.nextWake && Date.now() > new Date(s.scheduledFor || s.nextWake).getTime() + GRACE_MS;
    if (stuckRunning || overdue) {
      if (stuckRunning) { await store.unlock(s.id); }
      const r = await wake(s.id, { seq: s.seq, source: 'watchdog', force: true }).catch((e) => ({ ok: false, error: e.message }));
      out.push({ id: s.id, reason: stuckRunning ? 'stuck-running' : 'overdue', result: r });
    }
  }
  return out;
}

const view = (s) => s;
module.exports = { create, wake, watchdog, list: store.list, get: store.get, backend: store.backend, schedulerMode: scheduler.mode, view };
