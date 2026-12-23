import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { Diagnostics } from './device-client/contract.ts';

export type ChecksumInput = Omit<Diagnostics, 'checksum'>;

type Checksum = (input: ChecksumInput, signal?: AbortSignal) => Promise<string>;

export const binaryChecksum =
  (path: string, args: string[] = [], timeoutMs = 5000): Checksum =>
  async ({ hardwareVersion, softwareVersion, firmwareVersion, status }, signal) => {
    const run = promisify(execFile)(path, args, {
      timeout: timeoutMs,
      windowsHide: true,
      signal,
      killSignal: 'SIGKILL',
    });
    // Early exits can break stdin. The process exit code carries the actual error.
    run.child.stdin?.on('error', () => {});
    run.child.stdin?.end(
      JSON.stringify({ hardwareVersion, softwareVersion, firmwareVersion, status }),
    );
    const { stdout } = await run;
    const checksum = stdout.trim();
    if (!checksum) {
      throw new Error('Checksum binary returned no output');
    }
    return checksum;
  };

const generator = fileURLToPath(new URL('../checksum-binary/checksum-generator', import.meta.url));

// Running directly on Windows and/or tests needs a separate path+args
export const generateChecksum =
  process.platform === 'win32'
    ? binaryChecksum(process.execPath, [generator])
    : binaryChecksum(generator);
