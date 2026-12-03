#!/usr/bin/env node
// One-line installer: `npx github:ssamuels8/vigil-mcp`. It runs the two Claude Code commands a
// person would otherwise type, and nothing else. `--dry-run` prints them without running.
import { spawnSync } from 'node:child_process';

const SOURCE = 'ssamuels8/vigil-mcp';
const steps = [
  ['plugin', 'marketplace', 'add', SOURCE],
  ['plugin', 'install', 'vigil@vigil-mcp'],
];
const dryRun = process.argv.includes('--dry-run');
const run = (args) => spawnSync('claude', args, { stdio: 'inherit' });

if (!dryRun && run(['--version']).error) {
  console.error('Claude Code was not found. Install it first: https://claude.com/claude-code');
  process.exit(1);
}
for (const step of steps) {
  console.log(`> claude ${step.join(' ')}`);
  if (dryRun) continue;
  const result = run(step);
  if (result.status !== 0) {
    console.error('That step failed. Nothing else was changed. You can run the commands by hand.');
    process.exit(result.status ?? 1);
  }
}
console.log(
  dryRun
    ? 'Dry run: nothing was installed.'
    : 'Vigil is installed. Start a new Claude Code session; there is nothing else to do.\nUndo at any time: /vigil:auto off, or claude plugin uninstall vigil@vigil-mcp',
);
