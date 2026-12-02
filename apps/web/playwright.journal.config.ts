import { defineConfig } from '@playwright/test';

/*
 * The hot-journal regression (e2e-journal/journal.spec.ts): the app's own database worker, served by Vite, killed part
 * way through commits in real WebKit and Chromium. Not part of `npm run e2e`: run with `npm run e2e:journal`.
 *
 * Each test launches its own persistent profile, because WebKit gives an ephemeral context no OPFS — the reason the
 * main e2e config runs Chromium only.
 */
const PORT = Number(process.env.JOURNAL_PORT ?? 5298);

export default defineConfig({
  testDir: 'e2e-journal',
  timeout: 600_000,
  workers: 1,
  retries: 0,
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/e2e-journal/probe.html`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
