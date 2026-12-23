import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Kysely } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createApi } from '../src/api.ts';
import * as checksum from '../src/checksum.ts';
import { createDatabase, type Database, migrate } from '../src/db/database.ts';
import { DeviceRepository } from '../src/db/devices.ts';
import type { Protocol } from '../src/device-client/contract.ts';
import * as rest from '../src/device-client/rest.ts';
import { Monitor } from '../src/monitor/monitor.ts';
import { startSimulatedDevice } from '../src/simulator/device.ts';

let postgres: StartedPostgreSqlContainer;
let db: Kysely<Database>;
let api: ReturnType<typeof createApi>;
let monitor: Monitor;
const simulatedDevices: Awaited<ReturnType<typeof startSimulatedDevice>>[] = [];

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:17-alpine').start();
  db = createDatabase(postgres.getConnectionUri());
  await migrate(db);
  api = createApi(new DeviceRepository(db));
});

beforeEach(async () => {
  await db.deleteFrom('devices').execute();
  monitor = new Monitor(new DeviceRepository(db));
});

afterEach(async () => {
  await Promise.all(simulatedDevices.map((device) => device.close()));
  simulatedDevices.length = 0;
});

afterAll(async () => {
  await db?.destroy();
  await postgres?.stop();
});

const request = (method: string, path: string, body?: unknown) =>
  api.request(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function startDevice(protocol: Protocol) {
  const device = await startSimulatedDevice({
    protocol,
    mode: 'healthy',
    port: 0,
    diagnostics: {
      hardwareVersion: 'rev B',
      softwareVersion: '2.4.1',
      firmwareVersion: '1.0.7',
      status: 'ok',
    },
  });
  simulatedDevices.push(device);
  return device;
}

async function addDevice(address: string): Promise<string> {
  const response = await request('POST', '/devices', { name: 'Device', type: 'router', address });
  expect(response.status).toBe(201);
  return (await response.json()).id;
}

async function getDevice(id: string) {
  const response = await request('GET', '/devices/status');
  expect(response.status).toBe(200);
  const devices = await response.json();
  return devices.find((device: { id: string }) => device.id === id);
}

test.each(['rest', 'grpc'] as const)('reads diagnostics from a %s device', async (protocol) => {
  const device = await startDevice(protocol);
  const id = await addDevice(`http://localhost:${device.port}`);
  expect(await getDevice(id)).toMatchObject({ state: 'UNKNOWN', lastCheckedAt: null });

  await monitor.pollAll();

  expect(await getDevice(id)).toEqual({
    id,
    name: 'Device',
    type: 'router',
    address: `http://localhost:${device.port}`,
    createdAt: expect.any(String),
    updatedAt: expect.any(String),
    state: 'UP',
    consecutiveFailures: 0,
    lastCheckedAt: expect.any(String),
    lastSeenAt: expect.any(String),
    checksum: expect.any(String),
    protocol,
    hardwareVersion: 'rev B',
    softwareVersion: '2.4.1',
    firmwareVersion: '1.0.7',
    deviceStatus: 'ok',
    checksumValid: true,
    lastError: null,
  });
});

test('goes DOWN after three failures and recovers on the first success', async () => {
  const device = await startDevice('rest');
  const id = await addDevice(`http://localhost:${device.port}`);
  await monitor.pollAll();

  device.setMode('down');
  await monitor.pollAll();
  await monitor.pollAll();
  expect(await getDevice(id)).toMatchObject({ state: 'UP', consecutiveFailures: 2 });

  await monitor.pollAll();
  expect(await getDevice(id)).toMatchObject({
    state: 'DOWN',
    consecutiveFailures: 3,
    softwareVersion: '2.4.1',
    lastError: expect.stringContaining('503'),
  });

  device.setMode('healthy');
  await monitor.pollAll();
  expect(await getDevice(id)).toMatchObject({
    state: 'UP',
    consecutiveFailures: 0,
    lastError: null,
  });
});

test('keeps the last readings when health succeeds but diagnostics fail', async () => {
  const device = await startDevice('rest');
  const id = await addDevice(`http://localhost:${device.port}`);
  await monitor.pollAll();

  const diagnostics = vi
    .spyOn(rest, 'fetchRestDiagnostics')
    .mockRejectedValue(new Error('unavailable'));
  try {
    await monitor.pollAll();
    expect(diagnostics).toHaveBeenCalledTimes(3);
  } finally {
    diagnostics.mockRestore();
  }

  expect(await getDevice(id)).toMatchObject({
    state: 'UP',
    consecutiveFailures: 0,
    protocol: 'rest',
    firmwareVersion: '1.0.7',
    lastError: 'diagnostics: unavailable',
  });
});

test('flags a checksum mismatch', async () => {
  const device = await startDevice('rest');
  const id = await addDevice(`http://localhost:${device.port}`);
  await monitor.pollAll();
  device.changeDiagnostics({ firmwareVersion: '6.6.6' });
  await monitor.pollAll();

  expect(await getDevice(id)).toMatchObject({ firmwareVersion: '6.6.6', checksumValid: false });
});

test('device stays UP when the checksum binary fails', async () => {
  const device = await startDevice('rest');
  const id = await addDevice(`http://localhost:${device.port}`);
  const generator = vi
    .spyOn(checksum, 'generateChecksum')
    .mockRejectedValueOnce(new Error('binary crashed'));
  try {
    await monitor.pollAll();
  } finally {
    generator.mockRestore();
  }

  expect(await getDevice(id)).toMatchObject({
    state: 'UP',
    checksumValid: null,
    lastError: 'checksum: binary crashed',
  });

  await monitor.pollAll();
  expect(await getDevice(id)).toMatchObject({ checksumValid: true, lastError: null });
});

test('picks up device changes while running', async () => {
  const [first, second] = [await startDevice('rest'), await startDevice('grpc')];
  monitor.start();
  try {
    const waitUntilUp = (id: string) =>
      expect.poll(async () => (await getDevice(id)).state, { timeout: 5_000 }).toBe('UP');

    const id = await addDevice(`http://localhost:${first.port}`);
    await waitUntilUp(id);

    const address = `http://localhost:${second.port}`;
    expect((await request('PATCH', `/devices/${id}`, { address })).status).toBe(200);
    await expect.poll(async () => (await getDevice(id)).protocol, { timeout: 5_000 }).toBe('grpc');

    expect((await request('DELETE', `/devices/${id}`)).status).toBe(204);
    expect(await getDevice(id)).toBeUndefined();
  } finally {
    await monitor.stop();
  }
});

test('counts unsupported device capabilities as one failed poll', async () => {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ protocol: 'snmp' }));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  try {
    const id = await addDevice(`http://localhost:${(server.address() as AddressInfo).port}`);
    await monitor.pollAll();
    const status = await getDevice(id);
    expect(status).toMatchObject({ state: 'UNKNOWN', consecutiveFailures: 1, protocol: null });
    expect(status.lastError).toContain('Invalid health response');
  } finally {
    server.close();
  }
});

test('GET /devices/status returns an array of devices with their latest status', async () => {
  const empty = await request('GET', '/devices/status');
  expect(empty.status).toBe(200);
  expect(await empty.json()).toEqual([]);

  const device = await startDevice('rest');
  const online = await addDevice(`http://localhost:${device.port}`);
  await monitor.pollAll();
  const pending = await addDevice('http://localhost:1');

  const response = await request('GET', '/devices/status');
  expect(response.status).toBe(200);
  const devices = await response.json();
  expect(devices).toHaveLength(2);
  expect(devices).toContainEqual(expect.objectContaining({ id: online, state: 'UP' }));
  expect(devices).toContainEqual(expect.objectContaining({ id: pending, state: 'UNKNOWN' }));
});

test('malformed JSON leaves the simulator mode unchanged', async () => {
  const device = await startDevice('rest');
  const base = `http://localhost:${device.port}`;
  const response = await fetch(`${base}/mode`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: '{"mode":"down"',
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: 'Invalid JSON' });
  expect(await (await fetch(`${base}/health`)).json()).toEqual({ protocol: 'rest' });
});

test.each(['?x=1', '#abc', '?', '#'])('rejects device addresses ending in %s', async (suffix) => {
  const id = await addDevice('http://simulator:4001');
  const address = `http://router${suffix}`;
  expect((await request('POST', '/devices', { name: 'Router', address })).status).toBe(400);
  expect((await request('PATCH', `/devices/${id}`, { address })).status).toBe(400);
  expect((await getDevice(id)).address).toBe('http://simulator:4001');
});

test('rejects bad input', async () => {
  const id = await addDevice('http://localhost:1');
  const device = { name: 'Copy', address: 'http://localhost:1/' };
  expect((await request('POST', '/devices', device)).status).toBe(409);
  expect((await request('POST', '/devices', { ...device, address: 'ftp://x' })).status).toBe(400);
  expect((await request('PATCH', `/devices/${id}`, {})).status).toBe(400);
  expect((await request('DELETE', '/devices/not-a-uuid')).status).toBe(400);
});

test('rename keeps type and status', async () => {
  const device = await startDevice('rest');
  const id = await addDevice(`http://localhost:${device.port}`);
  await monitor.pollAll();
  const response = await request('PATCH', `/devices/${id}`, { name: 'Renamed' });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ name: 'Renamed', type: 'router' });
  expect((await getDevice(id)).state).toBe('UP');
});

test('GET /health reports a healthy service and database', async () => {
  const response = await request('GET', '/health');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('Swagger lists the health, status and device management operations', async () => {
  const response = await request('GET', '/openapi.json');
  expect(response.status).toBe(200);
  const document = await response.json();
  expect(document.openapi).toBe('3.1.2');
  expect(document.paths).toEqual({
    '/health': { get: expect.any(Object) },
    '/devices/status': { get: expect.any(Object) },
    '/devices': { post: expect.any(Object) },
    '/devices/{id}': { patch: expect.any(Object), delete: expect.any(Object) },
  });
});

test('retries a transient health failure within the same poll', async () => {
  let attempts = 0;
  const server = createServer((req, res) => {
    if (req.url === '/health') {
      if (++attempts === 1) return res.writeHead(503).end();
      return res.end(JSON.stringify({ protocol: 'rest' }));
    }
    res.end(
      JSON.stringify({
        hardwareVersion: '1',
        softwareVersion: '2',
        firmwareVersion: '3',
        status: 'ok',
        checksum: 'test',
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  try {
    const id = await addDevice(`http://localhost:${(server.address() as AddressInfo).port}`);
    await monitor.pollAll();
    expect(attempts).toBe(2);
    expect(await getDevice(id)).toMatchObject({
      state: 'UP',
      consecutiveFailures: 0,
      lastError: null,
    });
  } finally {
    server.close();
  }
});

test('moving a device clears its status and discards late results', async () => {
  const device = await startDevice('rest');
  const id = await addDevice(`http://localhost:${device.port}`);
  await monitor.pollAll();
  const repo = new DeviceRepository(db);
  const [previous] = await repo.list();
  await repo.update(id, { address: 'http://localhost:2' });
  expect.assert(previous);
  await repo.recordProbe(previous, { reachable: true, protocol: 'rest', error: null });
  expect(await getDevice(id)).toMatchObject({
    state: 'UNKNOWN',
    lastCheckedAt: null,
    checksum: null,
    protocol: null,
  });
});

test('serves the Swagger page and its assets locally', async () => {
  const page = await request('GET', '/docs');
  expect(page.status).toBe(200);
  expect(page.headers.get('content-type')).toContain('text/html');
  const html = await page.text();
  expect(html).toContain('/openapi.json');
  for (const asset of ['swagger-ui.css', 'swagger-ui-bundle.js']) {
    expect(html).toContain(`/docs/${asset}`);
    const response = await request('GET', `/docs/${asset}`);
    expect(response.status).toBe(200);
    expect((await response.text()).length).toBeGreaterThan(1000);
  }
});
