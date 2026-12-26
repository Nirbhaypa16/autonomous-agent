// Called by QStash at the scheduled instant. The function runs, decides, re-arms (or finishes) and EXITS.
const agent = require('../lib/agent');
const { json, isWake } = require('../lib/http');
module.exports = async (req, res) => {
  if (!isWake(req)) return json(res, 401, { error: 'unauthorized' });
  const { id, seq } = req.query || {};
  if (!id) return json(res, 400, { error: 'missing id' });
  try { json(res, 200, await agent.wake(id, { seq, source: 'qstash' })); }
  catch (e) { json(res, 500, { error: e.message }); } // non-2xx => QStash retries automatically
};
