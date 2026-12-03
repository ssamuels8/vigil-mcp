import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { within } from '../src/inventory.ts';
const cli = resolve(process.env.VIGIL_HOOK ? 'dist/cli.js' : 'src/cli.ts');
test('every command returns JSON, concise defaults and JSON errors in an isolated home', () => {
  const temp = mkdtempSync(join(tmpdir(), 'vigil-cli-'));
  try {
    const home = join(temp, 'home'),
      project = join(temp, 'project'),
      vigil = join(temp, 'vigil'),
      bin = join(temp, 'bin');
    mkdirSync(home);
    mkdirSync(project);
    mkdirSync(vigil);
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'claude'),
      '#!/bin/sh\n[ "$1" = --version ] || exit 99\nprintf "2.1.295\\n"\n',
      { mode: 0o700 },
    );
    // Child environment only; does not change the process's real home or settings.
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      VIGIL_MCP_HOME: vigil,
      PATH: bin + ':' + process.env.PATH,
    };
    const note = JSON.stringify({
      goal: 'Fix',
      decisions: [{ decision: 'Keep API', reason: 'Compatibility' }],
      files: [{ path: 'src/a.ts', from: 1, to: 2, change: 'Fix' }],
      verification: [{ command: 'npm test', result: 'passed' }],
      ruledOut: [],
      next: ['Review'],
      unverified: ['Linux'],
    });
    const run = (args: string[], input = '') =>
      spawnSync(process.execPath, [cli, ...args], { cwd: project, env, input, encoding: 'utf8' });
    for (const command of ['kept', 'audit', 'doctor', 'handoff', 'levers']) {
      const json = run([command, '--json'], command === 'handoff' ? note : '');
      assert.equal(json.status, 0, json.stderr);
      const data = JSON.parse(json.stdout);
      assert.ok(data && typeof data === 'object');
      if (command === 'kept') {
        assert.equal(data.firstRequestTokens, null);
        assert.equal(data.above200kWeightedSharePct, null);
      }
      const plain = run([command], command === 'handoff' ? note : '');
      assert.equal(plain.status, 0, plain.stderr);
      assert.ok(plain.stdout.trim().split('\n').length <= 12, command + ': ' + plain.stdout);
    }
    const first = run(['first']);
    assert.equal(first.status, 0);
    assert.equal(first.stdout.trim().split('\n').length, 2);
    const plan = run(['audit', '--plan', '--json']);
    assert.equal(JSON.parse(plan.stdout).items, 0);
    const baseline = join(temp, 'baseline.json');
    writeFileSync(
      baseline,
      JSON.stringify([{ arm: 'normal', success: true, firstContext: 42000 }]),
    );
    const check = run(['doctor', '--results', baseline, '--save-baseline', '--json']);
    assert.equal(JSON.parse(check.stdout).current, 42000);
    assert.equal(JSON.parse(run(['kept', '--json']).stdout).firstRequestTokens, 42000);
    for (const args of [
      ['missing', '--json'],
      ['audit', '--unknown', '--json'],
      ['doctor', '--results', '--json'],
      ['handoff', '--json'],
    ]) {
      const r = run(args);
      assert.equal(r.status, 1);
      assert.equal(typeof JSON.parse(r.stdout).error, 'string');
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
test('POSIX containment handles spaces, sibling prefixes and normalized traversal', () => {
  assert.equal(
    within('/tmp/project with spaces', '/tmp/project with spaces/.claude/agents/a.md'),
    true,
  );
  assert.equal(within('/tmp/project', '/tmp/project-other/agent.md'), false);
  assert.equal(within('/tmp/project', '/tmp/project/../outside'), false);
  assert.equal(within('/tmp/project', '/tmp/project/agents/../skills'), true);
});
