import { fileURLToPath } from 'node:url';
import {
  credentials,
  makeGenericClientConstructor,
  type ServiceDefinition,
  type ServiceError,
} from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { type Diagnostics, diagnosticsSchema } from './contract.ts';

const proto = loadSync(fileURLToPath(new URL('../../proto/device.proto', import.meta.url)));
const serviceName = 'device.v1.DeviceService';

export const deviceService = proto[serviceName] as ServiceDefinition;

const DeviceClient = makeGenericClientConstructor(deviceService, serviceName);

export async function fetchGrpcDiagnostics(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<Diagnostics> {
  const client = new DeviceClient(`${host}:${port}`, credentials.createInsecure());
  try {
    const result = await new Promise((resolve, reject) => {
      if (!client.GetDiagnostics) throw new Error('Missing GetDiagnostics RPC');
      client.GetDiagnostics(
        {},
        { deadline: Date.now() + timeoutMs },
        (error: ServiceError | null, data: unknown) => (error ? reject(error) : resolve(data)),
      );
    });
    return diagnosticsSchema.parse(result);
  } finally {
    client.close();
  }
}
