import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { doctor, nodeSupported } from '../src/doctor.ts';
const base = resolve(import.meta.dirname, '..');

test('doctor: Node floor and honest registration/version checks', () => {
  assert.equal(nodeSupported('22.17.0'), false);
  assert.equal(nodeSupported('22.18.0'), true);
  assert.equal(nodeSupported('24.0.0'), true);
  const home = mkdtempSync(join(tmpdir(), 'vigil-doctor-'));
  process.env.VIGIL_MCP_HOME = join(home, 'storage');
  try {
    const d = doctor(base, home, '2.1.295 (Claude Code)');
    assert.equal(d.nodeSupported, true);
    assert.equal(d.hooksPackaged, true);
    assert.equal(d.hooksRegistration, 'not confirmed');
    assert.equal(d.ledgerWritable, true);
    assert.equal(
      d.claudeCompatibility,
      '18 baseline/ablation requests saved; full interactive hooks unverified',
    );
    assert.equal(statSync(join(home, 'storage', 'ledger.jsonl')).mode & 0o777, 0o600);
    mkdirSync(join(home, '.claude', 'plugins'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'vigil@vigil-mcp': true } }),
    );
    writeFileSync(
      join(home, '.claude', 'plugins', 'installed_plugins.json'),
      JSON.stringify({ plugins: { 'vigil@vigil-mcp': [{ installPath: base, scope: 'user' }] } }),
    );
    assert.equal(
      doctor(base, home, '9.9.9').hooksRegistration,
      'configured; confirm active events in /hooks',
    );
    assert.equal(doctor(base, home, '9.9.9').claudeCompatibility, 'untested version');
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('doctor: refuses symlink ledger without modifying its target', () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil-doctor-link-'));
  const target = join(home, 'target');
  writeFileSync(target, 'keep');
  symlinkSync(target, join(home, 'ledger.jsonl'));
  process.env.VIGIL_MCP_HOME = home;
  try {
    assert.equal(doctor(base, home, '2.1.295').ledgerWritable, false);
    assert.equal(readFileSync(target, 'utf8'), 'keep');
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('statusline: reads actual current input usage, ignores output, and tolerates missing or corrupt input', () => {
  const path = join(base, process.env.VIGIL_HOOK ? 'dist/statusline.js' : 'src/statusline.ts');
  const run = (input: string) => spawnSync('node', [path], { input, encoding: 'utf8' });
  const a = run(
    JSON.stringify({
      context_window: {
        current_usage: {
          input_tokens: 100,
          cache_read_input_tokens: 200000,
          cache_creation_input_tokens: 3000,
          output_tokens: 999999,
        },
      },
    }),
  );
  assert.equal(a.status, 0);
  assert.match(a.stdout, /203.1k/);
  assert.match(a.stdout, /200.0k/);
  assert.equal(a.stderr, '');
  assert.equal(run('bad').stdout, '');
  assert.match(run('{}').stdout, /unknown/);
});
test('packaged CLI: doctor JSON and handoff work from a path with spaces', () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil cli ')),
    cli = join(base, process.env.VIGIL_HOOK ? 'dist/cli.js' : 'src/cli.ts');
  const r = spawnSync('node', [cli, 'doctor', '--json'], {
    encoding: 'utf8',
    env: { ...process.env, VIGIL_MCP_HOME: home },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).ledgerWritable, true);
  const h = spawnSync('node', [cli, 'handoff'], {
    input: JSON.stringify({
      goal: 'g',
      decisions: [],
      files: [],
      next: ['test'],
      unverified: ['live'],
    }),
    encoding: 'utf8',
    env: { ...process.env, VIGIL_MCP_HOME: home },
  });
  assert.equal(h.status, 0, h.stderr);
  assert.match(h.stdout, /Saved handoff/);
  assert.match(h.stdout, /New session:/);
});
