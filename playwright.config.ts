import { defineConfig, devices } from '@playwright/test';

const PORT = 3107;
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // Needs `npm run build` first. API answers are replayed from the fixture file, no network is used.
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/status`,
    env: { CITESENTRY_FIXTURES: 'tests/fixtures/demo.json', GROQ_API_KEY: '', GEMINI_API_KEY: '' },
    reuseExistingServer: false,
  },
});
