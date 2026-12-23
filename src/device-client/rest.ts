import { z } from 'zod';
import { capabilitiesSchema, diagnosticsSchema } from './contract.ts';

const getJson = async <T>(url: string, schema: z.ZodType<T>, timeoutMs: number, action: string) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`GET ${url} returned ${response.status}`);
  }
  const json = await response.json();
  const { success, error, data } = schema.safeParse(json);
  if (!success) {
    throw new Error(`Invalid ${action} from ${url}: ${z.prettifyError(error)}`);
  }
  return data;
};

export function fetchCapabilities(address: string, timeoutMs: number) {
  return getJson(`${address}/health`, capabilitiesSchema, timeoutMs, 'health response');
}

export function fetchRestDiagnostics(address: string, timeoutMs: number) {
  return getJson(`${address}/diagnostics`, diagnosticsSchema, timeoutMs, 'diagnostics');
}
