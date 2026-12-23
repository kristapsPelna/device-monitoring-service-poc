import { config } from '../config.ts';
import { log } from '../logger.ts';
import { startSimulatedDevice } from './device.ts';

const monitorUrl = process.env.MONITOR_URL || `http://localhost:${config.PORT}`;
const simulatorHost = process.env.SIMULATOR_HOST || 'localhost';

const devices = [
  { name: 'Edge router', type: 'router', protocol: 'rest', mode: 'healthy', port: 4001 },
  { name: 'Core switch', type: 'switch', protocol: 'grpc', mode: 'healthy', port: 4002 },
  { name: 'Lobby camera', type: 'camera', protocol: 'rest', mode: 'flaky', port: 4003 },
  { name: 'Main door', type: 'door_access', protocol: 'grpc', mode: 'healthy', port: 4004 },
  { name: 'Parking camera', type: 'camera', protocol: 'rest', mode: 'down', port: 4005 },
] as const;

const diagnostics = {
  hardwareVersion: 'rev B',
  softwareVersion: '2.4.1',
  firmwareVersion: '1.0.7',
  status: 'ok',
};

const startedDevices: Awaited<ReturnType<typeof startSimulatedDevice>>[] = [];
for (const { name, type, protocol, mode, port } of devices) {
  startedDevices.push(await startSimulatedDevice({ protocol, mode, port, diagnostics }));

  const response = await fetch(`${monitorUrl}/devices`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, type, address: `http://${simulatorHost}:${port}` }),
  });
  // 409: already registered by an earlier run
  if (!response.ok && response.status !== 409) {
    throw new Error(`Could not register ${name}: ${response.status} ${await response.text()}`);
  }
  log.info({ name, protocol, mode, port }, 'Simulated device ready');
}

const shutdown = () => Promise.all(startedDevices.map((device) => device.close()));
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
