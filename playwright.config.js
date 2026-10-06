const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  fullyParallel: true,
  timeout: 20_000,
  expect: { timeout: 6_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 2,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{
    name: 'iphone-webkit',
    use: { ...devices['iPhone 13'], browserName: 'webkit', viewport: { width: 390, height: 844 } }
  }]
});
