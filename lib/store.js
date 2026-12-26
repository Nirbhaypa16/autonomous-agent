// Persistent state. Upstash Redis (REST) when configured, JSON files otherwise.
// State survives process restarts and serverless cold starts.
const fs = require('fs');
const os = require('os');
const path = require('path');

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const useRedis = !!(REDIS_URL && REDIS_TOKEN);

async function redis(cmd) {
  const r = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (j.error) throw new Error('Redis: ' + j.error);
  return j.result;
}

// ---- file backend ----
const DIR = process.env.DATA_DIR ||
  (process.env.VERCEL ? path.join(os.tmpdir(), 'agent-data') : path.join(__dirname, '..', '.data'));
const fileOf = (id) => path.join(DIR, `${id}.json`);
const ensure = () => fs.mkdirSync(DIR, { recursive: true });

async function get(id) {
  if (useRedis) {
    const v = await redis(['GET', `agent:${id}`]);
    return v ? JSON.parse(v) : null;
  }
  try { return JSON.parse(fs.readFileSync(fileOf(id), 'utf8')); } catch { return null; }
}

async function save(state) {
  state.updatedAt = new Date().toISOString();
  if (useRedis) {
    await redis(['SET', `agent:${state.id}`, JSON.stringify(state)]);
    await redis(['SADD', 'agents', state.id]);
    return state;
  }
  ensure();
  const tmp = fileOf(state.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, fileOf(state.id)); // atomic: a crash never leaves half-written state
  return state;
}

async function list() {
  if (useRedis) {
    const ids = (await redis(['SMEMBERS', 'agents'])) || [];
    const all = await Promise.all(ids.map(get));
    return all.filter(Boolean);
  }
  ensure();
  return fs.readdirSync(DIR).filter((f) => f.endsWith('.json'))
    .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return null; } })
    .filter(Boolean);
}

// Mutual exclusion so a duplicate delivery / watchdog + real wake can't run twice.
async function lock(id, ttlSec = 120) {
  if (useRedis) return (await redis(['SET', `lock:${id}`, '1', 'NX', 'EX', String(ttlSec)])) === 'OK';
  ensure();
  const f = path.join(DIR, `${id}.lock`);
  try {
    const st = fs.statSync(f);
    if (Date.now() - st.mtimeMs < ttlSec * 1000) return false;
    fs.unlinkSync(f);
  } catch {}
  try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return true; } catch { return false; }
}
async function unlock(id) {
  if (useRedis) { await redis(['DEL', `lock:${id}`]); return; }
  try { fs.unlinkSync(path.join(DIR, `${id}.lock`)); } catch {}
}

module.exports = { get, save, list, lock, unlock, backend: useRedis ? 'upstash-redis' : 'file:' + DIR };
