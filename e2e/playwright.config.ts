import { defineConfig } from "@playwright/test";

// Independent base URL: the QA worker starts its own server on this port.
// Override with BASE_URL=... if needed.
const BASE_URL = process.env.BASE_URL || "http://localhost:18088";

export default defineConfig({
  testDir: "./tests",
  // Full-game / reconnect flows involve several waits; keep a generous ceiling.
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],
  use: {
    baseURL: BASE_URL,
    // Use the locally installed Chrome so no browser download is needed.
    channel: process.env.PW_CHANNEL || "chrome",
    headless: true,
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 15_000,
    navigationTimeout: 25_000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    // Disable browser extensions in the test profile. Third-party security
    // suites (e.g. Kaspersky) inject content scripts into every page, which
    // both pollutes console-error assertions and can trip our strict CSP. The
    // app itself is unaffected — this only keeps the automation profile clean.
    launchOptions: {
      args: [
        "--disable-extensions",
        "--disable-component-extensions-with-background-pages",
        "--disable-default-apps",
      ],
    },
  },
  outputDir: "test-results",
});
