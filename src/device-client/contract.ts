import { z } from 'zod';

export const protocolSchema = z.enum(['rest', 'grpc']);

export type Protocol = z.infer<typeof protocolSchema>;

export const capabilitiesSchema = z.discriminatedUnion('protocol', [
  z.object({ protocol: z.literal('rest') }),
  z.object({ protocol: z.literal('grpc'), port: z.number().int().positive() }),
]);

export const diagnosticsSchema = z.object({
  hardwareVersion: z.string(),
  softwareVersion: z.string(),
  firmwareVersion: z.string(),
  status: z.string(),
  checksum: z.string(),
});

export type Diagnostics = z.infer<typeof diagnosticsSchema>;
