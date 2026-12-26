# Autonomous Waking Agent

Agent जो objective समझता है, अपना अगला wake-up खुद तय करके persist करता है, पूरी तरह बंद हो जाता है, समय पर अपने-आप जागता है, तय करता है कि और wake-up चाहिए या नहीं, और दोहराता या terminate हो जाता है।

## Architecture

| Requirement | Local (Windows/Linux) | Vercel (cloud) |
|---|---|---|
| Understand | `lib/understand.js` (chrono-node, IST default) | same |
| Persist state | `.data/*.json` (atomic write) | Upstash Redis |
| Sleep (process exit) | CLI exit होता है | Function return होता है, कुछ चलता नहीं रहता |
| Wake | Windows Task Scheduler / `at` | Upstash QStash → `POST /api/wake` |
| Decide | `decideNext()` in `lib/agent.js` | same |
| Missed/failed | `StartWhenAvailable` + `watchdog` | Daily Vercel Cron `/api/watchdog` + QStash retries |

Reliability: stale/duplicate delivery `seq` से ignore, lock से double-run नहीं, state work से पहले save, work के 3 retries (backoff), late wake पर `LATE by Ns` log, missed recurring slots skip (burst नहीं), 7 दिन से दूर target पर checkpoint hops, past target पर तुरंत catch-up।

## Local demo
```
npm install
node cli.js create "every 1 minutes for 2 times"
node cli.js list
node cli.js show <id>
```
`create` के बाद process exit हो जाता है। Windows Task Scheduler में task बनता है जो `node cli.js wake <id> <seq>` चलाता है।

## Vercel deploy
देखें चैट वाली step-by-step guide। Env vars के लिए `.env.example` देखें।
