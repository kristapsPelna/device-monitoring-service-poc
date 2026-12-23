import { readFile } from 'node:fs/promises';
import { CamelCasePlugin, type Generated, Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';
import type { Protocol } from '../device-client/contract.ts';
import { log } from '../logger.ts';
import type { DeviceState } from '../monitor/state.ts';

export const deviceTypes = ['router', 'switch', 'camera', 'door_access', 'other'] as const;
type DeviceType = (typeof deviceTypes)[number];

export interface Database {
  devices: {
    id: Generated<string>;
    name: string;
    type: DeviceType;
    address: string;
    createdAt: Generated<Date>;
    updatedAt: Generated<Date>;
    state: Generated<DeviceState>;
    protocol: Protocol | null;
    hardwareVersion: string | null;
    softwareVersion: string | null;
    firmwareVersion: string | null;
    deviceStatus: string | null;
    checksum: string | null;
    checksumValid: boolean | null;
    consecutiveFailures: Generated<number>;
    lastError: string | null;
    lastCheckedAt: Date | null;
    lastSeenAt: Date | null;
  };
}

export function createDatabase(connectionString: string) {
  const pool = new pg.Pool({ connectionString });
  // pg crashes the process on a dropped idle connection if nobody listens
  pool.on('error', (err) => log.error({ err }, 'Idle database connection failed'));
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool }),
    plugins: [new CamelCasePlugin()],
  });
}

export async function migrate(db: Kysely<Database>) {
  const schema = await readFile(new URL('../../migrations/001_init.sql', import.meta.url), 'utf8');
  await sql.raw(schema).execute(db);
}
