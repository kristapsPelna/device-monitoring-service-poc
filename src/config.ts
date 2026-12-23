import { z } from 'zod';

const positiveInt = z.coerce.number().int().positive();

const schema = z.object({
  PORT: positiveInt.default(3000),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/monitor'),

  POLL_INTERVAL_MS: positiveInt.default(5_000),
  REQUEST_TIMEOUT_MS: positiveInt.default(2_000),
});

// Compose passes unset variables as empty strings.
const env = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value));
const result = schema.safeParse(env);
if (!result.success) {
  throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
}

export const config = result.data;
