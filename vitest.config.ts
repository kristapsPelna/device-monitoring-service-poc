import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { LOG_LEVEL: 'silent', POLL_INTERVAL_MS: '20', REQUEST_TIMEOUT_MS: '1000' },
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    hookTimeout: 120_000, // the first run may have to pull the Postgres image
  },
});
