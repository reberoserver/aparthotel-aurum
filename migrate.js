'use strict';

/**
 * AURUM Platform — Controlled Database Migration CLI (Node.js 20 CommonJS)
 *
 * Executes schema verification, dry-run validation, or controlled migrations
 * independently from HTTP server startup (Phusion Passenger / cPanel SSH).
 *
 * Usage:
 *   node migrate.js --status     Inspect schema_migrations, pending migrations, and SHA-256 checksums (read-only)
 *   node migrate.js --dry-run    Validate checksums and count pending SQL statements without modifying the DB
 *   node migrate.js --apply      Execute pending migrations sequentially with strict failure isolation
 *   node migrate.js --help       Show CLI usage
 */

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

function registerRuntimeNodePaths(appRoot) {
  const candidates = [path.join(appRoot, 'node_modules')];

  if (process.env.NODE_PATH) {
    for (const entry of process.env.NODE_PATH.split(path.delimiter)) {
      if (entry && entry.trim()) {
        candidates.push(entry.trim());
      }
    }
  }

  const appName = path.basename(appRoot);
  const parentDir = path.dirname(appRoot);
  const grandParentDir = path.dirname(parentDir);
  const relTwoLevels = path.join(path.basename(parentDir), appName);
  const nodeMajor = process.versions.node.split('.')[0] || '20';
  const envRoots = [
    path.join(parentDir, 'nodevenv', appName),
    path.join(grandParentDir, 'nodevenv', relTwoLevels),
    path.join(grandParentDir, 'nodevenv', appName),
  ];

  for (const envRoot of envRoots) {
    candidates.push(path.join(envRoot, nodeMajor, 'lib', 'node_modules'));
    candidates.push(path.join(envRoot, '20', 'lib', 'node_modules'));
    candidates.push(path.join(envRoot, 'lib', 'node_modules'));
  }

  const resolved = [];
  const seen = new Set();
  for (const dir of candidates) {
    const normalized = path.resolve(dir);
    if (!seen.has(normalized) && fs.existsSync(normalized)) {
      seen.add(normalized);
      resolved.push(normalized);
    }
  }

  if (resolved.length > 0) {
    process.env.NODE_PATH = resolved.join(path.delimiter);
    if (typeof Module._initPaths === 'function') {
      Module._initPaths();
    }
  }
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(
    [
      'AURUM Controlled Database Migration CLI',
      '',
      'Usage:',
      '  node migrate.js --status    Inspect schema_migrations state & SHA-256 checksums (default, read-only)',
      '  node migrate.js --dry-run   Verify checksums and inspect pending statements without executing SQL',
      '  node migrate.js --apply     Execute pending migrations sequentially (writes schema_migrations only on success)',
    ].join('\n')
  );
  process.exit(0);
}

let action = 'status';
if (args.includes('--apply')) {
  action = 'apply';
} else if (args.includes('--dry-run')) {
  action = 'dry-run';
} else if (args.includes('--status') || args.length === 0) {
  action = 'status';
} else {
  console.error(`[AURUM-MIGRATE] Unknown argument(s): ${args.join(' ')}. Run "node migrate.js --help".`);
  process.exit(1);
}

const appRoot = __dirname;
registerRuntimeNodePaths(appRoot);

const serverBundlePath = path.resolve(appRoot, 'dist-server', 'server.cjs');
if (!fs.existsSync(serverBundlePath)) {
  console.error(
    `[AURUM-MIGRATE-FATAL] Production server bundle not found at ${serverBundlePath}. Run "npm run build" first.`
  );
  process.exit(1);
}

process.env.AURUM_MIGRATE_ACTION = action;
require(serverBundlePath);
