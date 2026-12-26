const crypto = require('crypto');
const safeEq = (a = '', b = '') => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
function json(res, code, body) { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); }
// QStash forwards our secret as Authorization (Upstash-Forward-Authorization)
const isWake = (req) => !!process.env.WAKE_SECRET && safeEq(bearer(req), process.env.WAKE_SECRET);
// Vercel Cron sends Authorization: Bearer $CRON_SECRET
const isCron = (req) => (!!process.env.CRON_SECRET && safeEq(bearer(req), process.env.CRON_SECRET)) || isWake(req);
const isAdmin = (req) => !process.env.ADMIN_TOKEN || safeEq(bearer(req), process.env.ADMIN_TOKEN);
module.exports = { json, isWake, isCron, isAdmin };
