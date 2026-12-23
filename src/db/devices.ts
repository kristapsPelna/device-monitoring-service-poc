import { type Kysely, type Selectable, sql } from 'kysely';
import type { Diagnostics, Protocol } from '../device-client/contract.ts';
import { nextState } from '../monitor/state.ts';
import type { Database } from './database.ts';

export type Device = Selectable<Database['devices']>;

type NewDevice = Pick<Device, 'name' | 'type' | 'address'>;

export interface ProbeResult {
  reachable: boolean;
  error: string | null;
  protocol?: Protocol;
  diagnostics?: Diagnostics;
  checksumValid?: boolean;
}

export class DeviceRepository {
  constructor(private readonly db: Kysely<Database>) {}

  async ping() {
    await sql`select 1`.execute(this.db);
  }

  list(): Promise<Device[]> {
    return this.db.selectFrom('devices').selectAll().orderBy('name').execute();
  }

  create(device: NewDevice) {
    return this.db
      .insertInto('devices')
      .values(device)
      .returning(['id', 'name', 'type', 'address', 'createdAt', 'updatedAt'])
      .executeTakeFirstOrThrow();
  }

  update(id: string, changes: Partial<NewDevice>) {
    return this.db.transaction().execute(async (transaction) => {
      const device = await transaction
        .selectFrom('devices')
        .select('address')
        .where('id', '=', id)
        .forUpdate()
        .executeTakeFirst();

      if (!device) return;

      const addressChange = changes.address && changes.address !== device.address;
      return transaction
        .updateTable('devices')
        .set({
          ...changes,
          updatedAt: new Date(),
          ...(addressChange && {
            state: 'UNKNOWN',
            consecutiveFailures: 0,
            protocol: null,
            hardwareVersion: null,
            softwareVersion: null,
            firmwareVersion: null,
            deviceStatus: null,
            checksum: null,
            checksumValid: null,
            lastError: null,
            lastCheckedAt: null,
            lastSeenAt: null,
          }),
        })
        .where('id', '=', id)
        .returning(['id', 'name', 'type', 'address', 'createdAt', 'updatedAt'])
        .executeTakeFirst();
    });
  }

  async delete(id: string) {
    const result = await this.db.deleteFrom('devices').where('id', '=', id).executeTakeFirst();
    return result.numDeletedRows > 0;
  }

  async recordProbe(device: Device, result: ProbeResult) {
    const next = nextState(device, result.reachable);
    const now = new Date();
    const { diagnostics, reachable, error, protocol, checksumValid } = result;

    const updated = await this.db
      .updateTable('devices')
      .set({
        ...next,
        lastCheckedAt: now,
        lastSeenAt: reachable ? now : undefined,
        lastError: error,
        protocol,
        // Preserve any existing values if no new diagnostics
        hardwareVersion: diagnostics?.hardwareVersion,
        softwareVersion: diagnostics?.softwareVersion,
        firmwareVersion: diagnostics?.firmwareVersion,
        deviceStatus: diagnostics?.status,
        checksum: diagnostics?.checksum,
        checksumValid: diagnostics ? (checksumValid ?? null) : undefined,
      })
      // ignore if the device was deleted
      .where('id', '=', device.id)
      // ignore if the device was moved
      .where('address', '=', device.address)
      .executeTakeFirst();

    if (updated.numUpdatedRows) {
      return { from: device.state, to: next.state };
    }
  }
}
