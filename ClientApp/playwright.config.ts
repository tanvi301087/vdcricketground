import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the real .NET API and SQL Server.
 * Start the backend (and, in development, `npm run dev`) on an EMPTY database first; see README.
 *   E2E_BASE_URL=http://localhost:5173 npm run e2e   (Vite dev server)
 *   E2E_BASE_URL=https://localhost:7180 npm run e2e  (React served by the .NET app)
 */
export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: './e2e/.results/results.json' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    ignoreHTTPSErrors: true,
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } }],
});
