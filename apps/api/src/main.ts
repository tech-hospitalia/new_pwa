import { loadEnv } from './config/env.js';
import { createApp } from './create-app.js';
import { log } from './http/log.js';
import { Database } from './db/database.js';
import { startOutboxWorker } from './domains/notifications/index.js';
import { startRetentionJob } from './domains/patients/index.js';
import { stopOnSignals } from './lifecycle.js';

const env = loadEnv();
const db = new Database(env.DATABASE_URL);
const app = await createApp(env, db);
// Durable outbox worker (state in PostgreSQL) on its own database identity (R-20).
// Disable with OUTBOX_WORKER=off when running a separate worker process. Fail closed without credentials.
if (env.OUTBOX_WORKER === 'on') {
  if (!env.WORKER_DATABASE_URL) throw new Error('Invalid configuration (fail closed): WORKER_DATABASE_URL is required when OUTBOX_WORKER=on');
  const workerDb = new Database(env.WORKER_DATABASE_URL, 2);
  stopOnSignals([startOutboxWorker(workerDb), startRetentionJob(workerDb)]);
}
app.enableShutdownHooks();
await app.listen(env.API_PORT, env.API_HOST);
log('info', 'api_listening', { port: env.API_PORT });
