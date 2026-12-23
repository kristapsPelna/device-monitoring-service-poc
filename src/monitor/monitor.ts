import { setTimeout } from 'node:timers/promises';
import pMap from 'p-map';
import pRetry from 'p-retry';
import { generateChecksum } from '../checksum.ts';
import { config } from '../config.ts';
import type { Device, DeviceRepository, ProbeResult } from '../db/devices.ts';
import { fetchGrpcDiagnostics } from '../device-client/grpc.ts';
import { fetchCapabilities, fetchRestDiagnostics } from '../device-client/rest.ts';
import { log } from '../logger.ts';

export class Monitor {
  private readonly stopping = new AbortController();
  private running?: Promise<void>;

  constructor(private readonly devices: DeviceRepository) {}

  start() {
    if (!this.running) {
      this.running = this.run();
    }
  }

  async stop() {
    this.stopping.abort();
    await this.running;
  }

  private async run() {
    const { signal } = this.stopping;
    while (!signal.aborted) {
      const startedAt = Date.now();
      try {
        await this.pollAll();
      } catch (error) {
        if (!signal.aborted) log.error({ err: error }, 'Polling round failed');
      }
      const ms = Math.max(0, config.POLL_INTERVAL_MS - (Date.now() - startedAt));
      try {
        await setTimeout(ms, undefined, { signal });
      } catch {}
    }
  }

  async pollAll() {
    const devices = await this.devices.list();
    await pMap(devices, (device) => this.pollDevice(device), { concurrency: 20 });
  }

  private async pollDevice(device: Device) {
    if (this.stopping.signal.aborted) {
      return;
    }
    const deviceLog = log.child({ deviceId: device.id, device: device.name });
    try {
      const result = await this.probeDevice(device.address);
      if (this.stopping.signal.aborted) return;
      if (result.error) {
        deviceLog.debug({ error: result.error }, 'Check failed');
      }
      const change = await this.devices.recordProbe(device, result);
      if (change && change.from !== change.to) {
        const details = { ...change, error: result.error };
        if (change.to === 'DOWN') {
          deviceLog.warn(details, 'Device is DOWN');
        } else {
          deviceLog.info(details, `Device is ${change.to}`);
        }
      }
    } catch (err) {
      deviceLog.error({ err }, 'Could not record check');
    }
  }

  private async probeDevice(address: string): Promise<ProbeResult> {
    const timeoutMs = config.REQUEST_TIMEOUT_MS;
    const options = {
      retries: 2,
      minTimeout: 200,
      signal: this.stopping.signal,
    };

    try {
      const capabilities = await pRetry(() => fetchCapabilities(address, timeoutMs), options);
      const { protocol } = capabilities;
      const result: ProbeResult = { reachable: true, protocol, error: null };
      try {
        result.diagnostics = await pRetry(() => {
          if (protocol === 'rest') {
            return fetchRestDiagnostics(address, timeoutMs);
          }
          return fetchGrpcDiagnostics(new URL(address).hostname, capabilities.port, timeoutMs);
        }, options);
      } catch (error) {
        return { ...result, error: `diagnostics: ${formatError(error)}` };
      }

      try {
        const checksum = await generateChecksum(result.diagnostics, this.stopping.signal);
        return { ...result, checksumValid: checksum === result.diagnostics.checksum };
      } catch (error) {
        return { ...result, error: `checksum: ${formatError(error)}` };
      }
    } catch (error) {
      return { reachable: false, error: `health: ${formatError(error)}` };
    }
  }
}

const formatError = (error: unknown) => {
  if (error instanceof Error) {
    const cause = error.cause as NodeJS.ErrnoException | undefined;
    return cause ? `${error.message} (${cause.code || cause.message})` : error.message;
  }
  return `${error}`;
};
