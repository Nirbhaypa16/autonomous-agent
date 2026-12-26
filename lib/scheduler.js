// Arms ONE future wake-up. After this returns, nothing of ours is running:
//  - Vercel/cloud : Upstash QStash holds the message and calls POST /api/wake at the exact time.
//  - Local        : the OS scheduler (Windows Task Scheduler / `at`) launches `node cli.js wake` later.
const { execFileSync } = require('child_process');
const path = require('path');

const QSTASH_TOKEN = process.env.QSTASH_TOKEN;
const QSTASH_URL = (process.env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/$/, '');
const appUrl = () =>
  (process.env.APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')
  ).replace(/\/$/, '');

const mode = () => (QSTASH_TOKEN && appUrl() ? 'qstash' : 'local-os');

async function arm(id, seq, when) {
  return mode() === 'qstash' ? armQStash(id, seq, when) : armLocal(id, seq, when);
}

async function armQStash(id, seq, when) {
  const dest = `${appUrl()}/api/wake?id=${encodeURIComponent(id)}&seq=${seq}`;
  const notBefore = Math.max(Math.floor(when.getTime() / 1000), Math.floor(Date.now() / 1000) + 1);
  const r = await fetch(`${QSTASH_URL}/v2/publish/${dest}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${QSTASH_TOKEN}`,
      'Upstash-Not-Before': String(notBefore),
      'Upstash-Retries': '5',
      'Upstash-Forward-Authorization': `Bearer ${process.env.WAKE_SECRET || ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ id, seq }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`QStash publish failed ${r.status}: ${JSON.stringify(j)}`);
  return { provider: 'qstash', ref: j.messageId };
}

function taskName(id, seq) { return `AutonomousAgent_${id}_${seq}`; }

function armLocal(id, seq, when) {
  const cli = path.resolve(__dirname, '..', 'cli.js');
  const name = taskName(id, seq);
  if (process.platform === 'win32') {
    const iso = new Date(Math.max(when.getTime(), Date.now() + 5000));
    const ps = `
$ErrorActionPreference='Stop'
$at=[DateTime]::Parse('${iso.toISOString()}',[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::RoundtripKind).ToLocalTime()
$a=New-ScheduledTaskAction -Execute '${process.execPath.replace(/'/g, "''")}' -Argument '"${cli}" wake ${id} ${seq}'
$t=New-ScheduledTaskTrigger -Once -At $at
$s=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -WakeToRun
Register-ScheduledTask -TaskName '${name}' -Action $a -Trigger $t -Settings $s -Force | Out-Null`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'pipe' });
    return { provider: 'windows-task-scheduler', ref: name };
  }
  // Linux/macOS: `at` (one-shot, minute resolution)
  const d = new Date(Math.max(when.getTime(), Date.now() + 60000));
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  execFileSync('at', ['-t', stamp], { input: `${process.execPath} ${cli} wake ${id} ${seq}\n`, stdio: ['pipe', 'pipe', 'pipe'] });
  return { provider: 'at', ref: stamp };
}

// Remove a task that already fired (local mode housekeeping)
function cleanupLocal(id, seq) {
  if (process.platform !== 'win32') return;
  try {
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `Unregister-ScheduledTask -TaskName '${taskName(id, seq)}' -Confirm:$false -ErrorAction SilentlyContinue`], { stdio: 'pipe' });
  } catch {}
}

module.exports = { arm, mode, cleanupLocal, appUrl };
