import { expect, test } from 'vitest';
import { binaryChecksum, generateChecksum } from './checksum.ts';

const diagnostics = {
  hardwareVersion: 'rev B',
  softwareVersion: '2.4.1',
  firmwareVersion: '1.0.7',
  status: 'ok',
};

// node stands in for the binary, works on any OS
const mockExecutable = (script: string, timeoutMs?: number) =>
  binaryChecksum(process.execPath, ['-e', script], timeoutMs);

test('the stub depends on every field', async () => {
  const original = await generateChecksum(diagnostics);
  for (const field of Object.keys(diagnostics)) {
    expect(await generateChecksum({ ...diagnostics, [field]: 'changed' })).not.toBe(original);
  }
});

test('sends only the four diagnostic fields to the generator in a fixed order', async () => {
  const echo = mockExecutable('process.stdin.pipe(process.stdout)');
  const reading = {
    checksum: 'reported',
    status: diagnostics.status,
    firmwareVersion: diagnostics.firmwareVersion,
    softwareVersion: diagnostics.softwareVersion,
    hardwareVersion: diagnostics.hardwareVersion,
  };
  await expect(echo(reading)).resolves.toBe(JSON.stringify(diagnostics));
});

test('fails if the binary crashes, prints nothing or hangs', async () => {
  await expect(mockExecutable('process.exit(3)')(diagnostics)).rejects.toThrow();
  await expect(mockExecutable('')(diagnostics)).rejects.toThrow('no output');
  await expect(
    mockExecutable('setInterval(() => {}, 1000)', 100)(diagnostics),
  ).rejects.toMatchObject({ killed: true });
});

test('fails if the executable is missing', async () => {
  await expect(binaryChecksum('./does-not-exist')(diagnostics)).rejects.toMatchObject({
    code: 'ENOENT',
  });
});

test('cancels a running checksum process', async () => {
  const controller = new AbortController();
  const running = mockExecutable('setInterval(()=>{},1000)')(diagnostics, controller.signal);
  controller.abort();
  await expect(running).rejects.toMatchObject({ name: 'AbortError' });
});
