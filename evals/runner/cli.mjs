#!/usr/bin/env node
// Command-line entry point. Commands that need no inference never ask for credentials.
import { parseArgs } from 'node:util';

const COMMANDS = {
  validate: () => import('./commands.mjs').then(m => m.validateCommand),
  list: () => import('./commands.mjs').then(m => m.listCommand),
  run: () => import('./commands.mjs').then(m => m.runCommand),
  preflight: () => import('./commands.mjs').then(m => m.preflightCommand),
  score: () => import('./commands.mjs').then(m => m.scoreCommand),
  compare: () => import('./commands.mjs').then(m => m.compareCommand),
  baseline: () => import('./commands.mjs').then(m => m.baselineCommand),
  calibrate: () => import('./commands.mjs').then(m => m.calibrateCommand),
  promote: () => import('./commands.mjs').then(m => m.promoteCommand),
};

const OPTIONS = {
  suite: { type: 'string' },
  variant: { type: 'string', multiple: true },
  experimental: { type: 'boolean' },
  archived: { type: 'boolean' },
  repeats: { type: 'string' },
  model: { type: 'string' },
  'judge-model': { type: 'string' },
  auth: { type: 'string' },
  manual: { type: 'boolean' },
  concurrency: { type: 'string' },
  timeout: { type: 'string' },
  out: { type: 'string' },
  'dry-run': { type: 'boolean' },
  baseline: { type: 'string' },
  'allow-blocked': { type: 'boolean' },
  mode: { type: 'string' },
  regrade: { type: 'boolean' },
  from: { type: 'string' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

export const USAGE = `Usage: node evals/runner/cli.mjs <command> [options] [selectors...]

Commands
  validate                       Validate scenarios, comparisons and calibration sets (offline)
  list      [--suite S]          List cases; --experimental and --archived widen the listing
  run       --suite S            Run behavior | value | negative | combined | regression | development
  preflight [--suite S]          Build profiles and fixtures and verify skill catalogs, without inference
  score     <run-dir>            Apply blind labels or the model judge to saved executions; --regrade re-runs deterministic checks
  compare   <run-dir>            Compare a run with the model's baseline (offline)
  baseline  <run-dir>            Record a run as the model's baseline (explicit; --allow-blocked acknowledges blocked cases)
  calibrate --mode judge|manual [selectors]   Measure judge quality; score manual labels with --from <dir>
  promote   <case> --from <run-dir>   Check promotion evidence for an experimental comparison

Options
  --repeats N (1–20, default 3)  --model provider/model  --auth subscription|api-key
  --concurrency N (1–8, default 3)  --timeout SECONDS (default 180)  --variant NAME  --manual
  --judge-model provider/model  --out DIR  --dry-run  --json
Selectors: a target (skill ID or agents-md), a scenario ID (target/name) or a case key (target/name#variant).`;

async function main(argv) {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h') {
    console.log(USAGE);
    return 0;
  }
  if (!COMMANDS[name]) {
    console.error(`Unknown command "${name}".\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true, strict: true });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const run = await COMMANDS[name]();
  return run(values, positionals);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.userFacing || error.name === 'CatalogError' || error.name === 'ProfileError' || error.code?.startsWith?.('ERR_PARSE_ARGS')
    ? `Error: ${error.message}` : error.stack);
  process.exitCode = 2;
}
