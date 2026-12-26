// GET  /api/agents        -> list agents + system info
// POST /api/agents {objective} -> understand + schedule (then the function returns; nothing keeps running)
const agent = require('../lib/agent');
const { json, isAdmin } = require('../lib/http');
module.exports = async (req, res) => {
  try {
    if (req.method === 'POST') {
      if (!isAdmin(req)) return json(res, 401, { error: 'bad admin token' });
      const objective = req.body && req.body.objective;
      return json(res, 201, await agent.create(objective));
    }
    const list = (await agent.list()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    json(res, 200, { backend: agent.backend, scheduler: agent.schedulerMode(), serverTime: new Date().toISOString(), agents: list });
  } catch (e) { json(res, 400, { error: e.message }); }
};
