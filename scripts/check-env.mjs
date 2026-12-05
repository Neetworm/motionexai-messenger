#!/usr/bin/env node
/**
 * MotionexAI Messenger — environment validation foundation.
 *
 * Validates that the required environment for each application is present and
 * well-formed. This is a lightweight, dependency-free pre-check; applications
 * also validate their own configuration at startup via @motionexai/config.
 *
 * Usage:
 *   node scripts/check-env.mjs           # validates .env in the current directory
 *   NODE_ENV=test node scripts/check-env.mjs
 *
 * The required-variable list grows with each milestone (database, identity,
 * LiveKit, notifications). Unknown variables are ignored, not rejected.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Required variables per application, with a short description. */
const SCHEMA = {
  common: [
    { name: 'NODE_ENV', description: 'Runtime environment' },
  ],
  api: [
    { name: 'API_PORT', description: 'API HTTP port', type: 'port' },
    { name: 'LOG_LEVEL', description: 'Log level', enum: ['trace', 'debug', 'info', 'warn', 'error'] },
  ],
  web: [
    { name: 'NEXT_PUBLIC_APP_URL', description: 'Public app URL' },
  ],
  worker: [
    { name: 'WORKER_INTERVAL_MS', description: 'Worker interval in ms', type: 'positiveInt' },
  ],
};

function parseEnvFile(path) {
  const values = {};
  if (!existsSync(path)) return values;
  const content = readFileSync(path, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function validateValue(entry, value) {
  const errors = [];
  if (value === undefined || value === '') {
    errors.push(`missing (required by ${entry.section})`);
    return errors;
  }
  if (entry.type === 'port') {
    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      errors.push(`"${value}" is not a valid port (1-65535)`);
    }
  }
  if (entry.type === 'positiveInt') {
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0) {
      errors.push(`"${value}" is not a positive integer`);
    }
  }
  if (entry.enum && !entry.enum.includes(value)) {
    errors.push(`"${value}" is not one of: ${entry.enum.join(', ')}`);
  }
  return errors;
}

function main() {
  const envPath = resolve(process.cwd(), '.env');
  const fileValues = parseEnvFile(envPath);
  // Merge process env (so callers can supply values without a .env file).
  const values = { ...fileValues, ...process.env };

  const errors = [];
  const checked = [];

  for (const [section, entries] of Object.entries(SCHEMA)) {
    for (const entry of entries) {
      const full = { ...entry, section };
      const value = values[entry.name];
      const problems = validateValue(full, value);
      if (problems.length > 0) {
        errors.push(`[${section}] ${entry.name}: ${problems.join('; ')}`);
      } else {
        checked.push(`[${section}] ${entry.name} = ${value}`);
      }
    }
  }

  if (errors.length > 0) {
    console.error('Environment validation FAILED:\n');
    for (const error of errors) console.error(`  x ${error}`);
    console.error(
      `\n${errors.length} problem(s). Fix the values above or copy .env.example to .env and fill it in.`,
    );
    process.exit(1);
  }

  console.log('Environment validation PASSED.\n');
  for (const line of checked) console.log(`  ok ${line}`);
  console.log('\nNote: database, identity, LiveKit and notification variables are added by later milestones.');
}

main();
