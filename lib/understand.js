// UNDERSTAND: turn a free-text objective into a schedule plan.
// "Wake up on December 25th, 2026, at 9 AM IST"      -> once @ 2026-12-25T03:30:00Z
// "every 2 hours for 5 times"                         -> recurring, max 5 wake-ups
// "every day at 9am until January 5 2027"            -> recurring until date
// "in 90 seconds"                                     -> once, relative
const chrono = require('chrono-node');

const UNIT_MS = { second: 1e3, sec: 1e3, minute: 6e4, min: 6e4, hour: 36e5, hr: 36e5, day: 864e5, week: 6048e5 };
const DEFAULT_TZ = Number(process.env.DEFAULT_TZ_OFFSET_MIN || 330); // IST = UTC+5:30

function understand(objective, now = new Date()) {
  let text = String(objective || '').trim();
  if (!text) throw new Error('Objective is empty');
  const ref = { instant: now, timezone: DEFAULT_TZ };
  const plan = { kind: 'once', everyMs: null, maxWakes: null, until: null, firstWake: null, missed: false, notes: [] };

  // "until <date>"
  const um = text.match(/\buntil\s+(.+)$/i);
  if (um) {
    const d = chrono.parseDate(um[1], ref, { forwardDate: true });
    if (d) { plan.until = d.toISOString(); text = text.slice(0, um.index); }
  }
  // "N times"
  const cm = text.match(/\b(?:for\s+)?(\d+)\s*(?:times|wake-?ups|occurrences)\b/i);
  if (cm) { plan.maxWakes = Number(cm[1]); text = text.replace(cm[0], ' '); }

  // recurrence
  let rm = text.match(/\bevery\s+(\d+)?\s*(second|sec|minute|min|hour|hr|day|week)s?\b/i);
  let everyMs = null;
  if (rm) everyMs = (rm[1] ? Number(rm[1]) : 1) * UNIT_MS[rm[2].toLowerCase()];
  else if ((rm = text.match(/\b(hourly|daily|weekly)\b/i))) everyMs = { hourly: 36e5, daily: 864e5, weekly: 6048e5 }[rm[1].toLowerCase()];
  if (everyMs) {
    plan.kind = 'recurring';
    plan.everyMs = everyMs;
    text = text.replace(rm[0], ' ');
  }

  const found = chrono.parse(text, ref, { forwardDate: true });
  if (found.length) {
    const f = found[0];
    plan.firstWake = f.start.date();
    const explicitYear = f.start.isCertain('year');
    if (plan.firstWake.getTime() < now.getTime() - 1000) {
      // Target already passed (e.g. instruction time elapsed while nobody was awake) => missed activation.
      if (plan.kind === 'recurring' && !explicitYear) {
        while (plan.firstWake.getTime() <= now.getTime()) plan.firstWake = new Date(plan.firstWake.getTime() + everyMs);
      } else {
        plan.missed = true;
        plan.originalTarget = plan.firstWake.toISOString();
        plan.notes.push(`Target ${plan.originalTarget} is already in the past -> treated as MISSED, firing catch-up immediately.`);
        plan.firstWake = new Date(now.getTime() + 2000);
      }
    }
  } else if (plan.kind === 'recurring') {
    plan.firstWake = new Date(now.getTime() + everyMs);
  } else {
    throw new Error(`Could not find a date/time in: "${objective}". Try "Wake up on December 25th, 2026, at 9 AM IST" or "every 2 hours".`);
  }
  plan.firstWake = plan.firstWake.toISOString();
  return plan;
}

module.exports = { understand };
