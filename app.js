'use strict';

/**
 * AURUM Platform — cPanel / Phusion Passenger Startup Entry Point
 * Compatible with Node.js 20.20.2+ in CommonJS Passenger (`lsnode`) environments.
 * Loads compiled production bundle `./dist-server/server.cjs`.
 */

const path = require('node:path');
const fs = require('node:fs');

// Ensure working directory is always the application root when launched by Passenger
const appRoot = __dirname;
if (process.cwd() !== appRoot) {
  process.chdir(appRoot);
}

// Default to production mode when launched via cPanel Passenger unless explicitly overridden
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

const serverEntry = path.resolve(appRoot, 'dist-server', 'server.cjs');
if (!fs.existsSync(serverEntry)) {
  console.error('[AURUM-FATAL] Compiled backend bundle not found at:', serverEntry);
  console.error('[AURUM-FATAL] Run "npm run build" before starting the application.');
  process.exit(1);
}

require(serverEntry);
