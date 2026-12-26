#!/usr/bin/env node
// Local entry point. Every command is a SHORT-LIVED process: it does its work and exits.
//   node cli.js create "Wake up on December 25th, 2026, at 9 AM IST"
//   node cli.js wake <id> <seq>      <- invoked later by the OS scheduler, not by a human
//   node cli.js list | show <id> | watchdog
const agent = require('./lib/agent');
(async () => {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'create') {
    const s = await agent.create(a);
    console.log(JSON.stringify({ id: s.id, nextWake: s.nextWake, scheduledFor: s.scheduledFor, scheduler: s.scheduler }, null, 2));
    console.log('Process now exits. Nothing is running; the OS will start us at the wake time.');
  } else if (cmd === 'wake') {
    console.log(JSON.stringify(await agent.wake(a, { seq: b, source: 'os-scheduler' }), null, 2));
  } else if (cmd === 'watchdog') {
    console.log(JSON.stringify(await agent.watchdog(), null, 2));
  } else if (cmd === 'show') {
    console.log(JSON.stringify(await agent.get(a), null, 2));
  } else if (cmd === 'list') {
    for (const s of await agent.list()) console.log(`${s.id}  ${s.status.padEnd(8)} wakes=${s.wakeCount} next=${s.nextWake || '-'}  "${s.objective}"`);
  } else {
    console.log('usage: node cli.js create "<objective>" | wake <id> <seq> | list | show <id> | watchdog');
  }
})().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
