import type { AddressInfo } from 'node:net';
import * as grpc from '@grpc/grpc-js';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { z } from 'zod';
import { type ChecksumInput, generateChecksum } from '../checksum.ts';
import type { Protocol } from '../device-client/contract.ts';
import { deviceService } from '../device-client/grpc.ts';

const modeSchema = z.enum(['healthy', 'flaky', 'down']);

type Mode = z.infer<typeof modeSchema>;

interface SimulatedDevice {
  protocol: Protocol;
  diagnostics: ChecksumInput;
  mode: Mode;
  port: number;
}

export async function startSimulatedDevice(options: SimulatedDevice) {
  let { mode, port } = options;
  const shouldFail = () => mode === 'down' || (mode === 'flaky' && Math.random() < 0.3);
  const diagnostics = {
    ...options.diagnostics,
    checksum: await generateChecksum(options.diagnostics),
  };

  const grpcServer = new grpc.Server();
  let grpcPort: number | undefined;
  if (options.protocol === 'grpc') {
    grpcServer.addService(deviceService, {
      GetDiagnostics: (_: unknown, reply: grpc.sendUnaryData<typeof diagnostics>) =>
        shouldFail() ? reply({ code: grpc.status.UNAVAILABLE }) : reply(null, diagnostics),
    });
    grpcPort = await new Promise((resolve, reject) =>
      grpcServer.bindAsync('0.0.0.0:0', grpc.ServerCredentials.createInsecure(), (error, port) =>
        error ? reject(error) : resolve(port),
      ),
    );
  }

  const app = new Hono();
  app.put('/mode', async (context) => {
    let json: unknown;
    try {
      json = await context.req.json();
    } catch {
      return context.json({ error: 'Invalid JSON' }, 400);
    }

    const body = z.object({ mode: modeSchema }).safeParse(json);
    if (!body.success) return context.json({ error: z.prettifyError(body.error) }, 400);
    mode = body.data.mode;
    return context.json({ mode });
  });

  app.use(async (context, next) => {
    if (shouldFail()) {
      return context.text('Unavailable', 503);
    }
    return next();
  });

  app.get('/health', (context) =>
    context.json(grpcPort ? { protocol: 'grpc', port: grpcPort } : { protocol: 'rest' }),
  );

  if (options.protocol === 'rest') {
    app.get('/diagnostics', (context) => context.json(diagnostics));
  }

  const server = serve({ fetch: app.fetch, port });
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  return {
    port: (server.address() as AddressInfo).port,
    setMode(next: Mode) {
      mode = next;
    },
    // leaves the old checksum in place, so it no longer matches
    changeDiagnostics(changes: Partial<ChecksumInput>) {
      Object.assign(diagnostics, changes);
    },
    async close() {
      grpcServer.forceShutdown();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
