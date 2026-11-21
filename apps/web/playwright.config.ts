import { defineConfig, devices } from '@playwright/test';

const PORT = 3200;
// HC_E2E_URL: run against an already running server that was started with NEXT_PUBLIC_E2E=1 (a dev server), skipping the two builds.
const EXTERNAL = process.env.HC_E2E_URL;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: EXTERNAL ?? `http://localhost:${PORT}`,
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: EXTERNAL ? undefined : {
    // Builds twice (normal build, then the build with the test hook) and serves the second.
    command: `node scripts/e2e-server.mjs ${PORT}`,
    url: `http://localhost:${PORT}`,
    timeout: 600_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
