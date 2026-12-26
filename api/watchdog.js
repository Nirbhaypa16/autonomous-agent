// Daily safety net (Vercel Cron). Recovers missed activations and agents stuck mid-run.
const agent = require('../lib/agent');
const { json, isCron } = require('../lib/http');
module.exports = async (req, res) => {
  if (!isCron(req)) return json(res, 401, { error: 'unauthorized' });
  try { json(res, 200, { recovered: await agent.watchdog() }); } catch (e) { json(res, 500, { error: e.message }); }
};
