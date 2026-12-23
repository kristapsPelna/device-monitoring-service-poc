import { z } from '@hono/zod-openapi';
import { deviceTypes } from './db/database.ts';
import { protocolSchema } from './device-client/contract.ts';
import { deviceStates } from './monitor/state.ts';

const deviceTypeSchema = z.enum(deviceTypes);

export const newDeviceSchema = z
  .object({
    name: z.string().trim().min(1).max(100).openapi({ example: 'Lobby camera' }),
    type: deviceTypeSchema.default('other'),
    address: z
      .url({ protocol: /^https?$/ })
      .refine((url) => !/[?#]/.test(url), 'Device addresses cannot contain a query or fragment')
      .overwrite((url) => url.replace(/\/+$/, ''))
      .openapi({
        example: 'http://192.168.1.20:8080',
        description: 'Base URL without /health, a query string or a fragment',
      }),
  })
  .openapi('NewDevice');

export const deviceUpdateSchema = newDeviceSchema
  .extend({ type: deviceTypeSchema }) // remove default type
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to update')
  .openapi('DeviceUpdate');

export const deviceSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    type: deviceTypeSchema,
    address: z.string(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .openapi('Device');

export const deviceWithStatusSchema = deviceSchema
  .extend({
    state: z.enum(deviceStates),
    protocol: protocolSchema.nullable(),
    hardwareVersion: z.string().nullable(),
    softwareVersion: z.string().nullable(),
    firmwareVersion: z.string().nullable(),
    deviceStatus: z.string().nullable().openapi({ description: 'Status reported by the device' }),
    checksum: z.string().nullable().openapi({ description: 'Checksum reported by the device' }),
    checksumValid: z.boolean().nullable().openapi({
      description: 'Matches our checksum or not. null if unverified',
    }),
    consecutiveFailures: z.number().int(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.date().nullable(),
    lastSeenAt: z.date().nullable(),
  })
  .openapi('DeviceWithStatus');

export const jsonResponse = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { 'application/json': { schema } },
});

const errorSchema = z.object({ error: z.string() }).openapi('Error');

export const badRequest = jsonResponse('Invalid request', errorSchema);
export const notFound = jsonResponse('Device not found', errorSchema);
export const conflict = jsonResponse('Address is already monitored', errorSchema);
