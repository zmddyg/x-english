'use strict';

const fs = require('node:fs');

// Prefer the browser installed with this Playwright version. A local executable
// remains available for environments whose packaged browser cannot run.
function chromiumOptions(chromium) {
  const override = process.env.XENGLISH_CHROMIUM_PATH;
  if (override) {
    if (!fs.existsSync(override)) throw new Error(`XENGLISH_CHROMIUM_PATH does not exist: ${override}`);
    return { executablePath: override };
  }
  if (fs.existsSync(chromium.executablePath())) return {};
  if (fs.existsSync('/usr/bin/chromium')) return { executablePath: '/usr/bin/chromium' };
  // Let Playwright report its standard installation instructions. Required
  // accessibility checks must fail, rather than silently skip, without Chromium.
  return {};
}

module.exports = { chromiumOptions };
