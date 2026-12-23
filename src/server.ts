import { serve } from '@hono/node-server';
import { createApi } from './api.ts';
import { config } from './config.ts';
import { createDatabase, migrate } from './db/database.ts';
import { DeviceRepository } from './db/devices.ts';
import { log } from './logger.ts';
import { Monitor } from './monitor/monitor.ts';

const db = createDatabase(config.DATABASE_URL);
await migrate(db);

const devices = new DeviceRepository(db);
const monitor = new Monitor(devices);
monitor.start();

const { fetch } = createApi(devices);
const server = serve({ fetch, port: config.PORT }, ({ port }) =>
  log.info(`Listening on http://localhost:${port} (docs at /docs)`),
);

async function shutdown(signal: string) {
  log.info({ signal }, 'Shutting down');
  await Promise.all([new Promise((resolve) => server.close(resolve)), monitor.stop()]);
  await db.destroy();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
