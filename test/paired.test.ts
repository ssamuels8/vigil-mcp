import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('paired runner: synthetic CLI verifies resume, repeats, results, checks, and worktree cleanup', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'vigil-paired-test-'))),
    repo = join(dir, 'repo'),
    bin = join(dir, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-C', repo, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args],
      { encoding: 'utf8' },
    );
  try {
    git('init', '-q', '-b', 'main');
    writeFileSync(join(repo, 'README.md'), 'Synthetic fixture');
    git('add', '.');
    git('commit', '-qm', 'fixture');
    writeFileSync(
      join(bin, 'claude'),
      `#!/usr/bin/env node
const fs=require('node:fs');const a=process.argv.slice(2);
if(a[0]==='auth')process.exit(99);
if(process.env.MOCK_LOGGED_OUT==='1')process.exit(1);
const i=a.indexOf('--resume');if(i>=0&&fs.readFileSync('.mock-session','utf8')!==a[i+1])process.exit(1);
if(i<0)fs.writeFileSync('.mock-session',a[a.indexOf('--session-id')+1]);
fs.writeFileSync('result.txt','pass');
const cost=(i>=0&&fs.existsSync('.mock-cost')?Number(fs.readFileSync('.mock-cost','utf8')):0)+0.01;fs.writeFileSync('.mock-cost',String(cost)); // running total, like the real CLI
console.log(JSON.stringify({type:'assistant',message:{id:a[a.indexOf('-p')+1],content:[],usage:{input_tokens:10,output_tokens:1}}}));
console.log(JSON.stringify({type:'result',is_error:false,num_turns:1,total_cost_usd:cost,usage:{input_tokens:10,cache_creation_input_tokens:20,cache_read_input_tokens:30,output_tokens:1},modelUsage:{'synthetic-only':{}}}));
`,
      { mode: 0o700 },
    );
    const task = join(dir, 'tasks.json');
    writeFileSync(
      task,
      JSON.stringify({
        tasks: [{ id: 'example', prompts: ['first', 'second'], check: 'test -f result.txt' }],
      }),
    );
    const runner = resolve(import.meta.dirname, '../scripts/paired.mjs'),
      out = join(dir, 'out');
    const args = [runner, '--run', '--repo', repo, '--tasks', task, '--out', out];
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const r = spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const s = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    assert.equal(s.rows.length, 6);
    assert.equal(s.cliInvocations, 12);
    assert.equal(s.summary.savingPct, 0);
    assert.equal(s.summary.pass, false);
    assert.ok(
      s.rows.every(
        (x: any) =>
          x.success &&
          x.prompts.length === 2 &&
          x.input === 20 &&
          x.turns === 2 &&
          Math.abs(x.costUsd - 0.02) < 1e-9,
      ),
    );
    assert.equal(
      git('worktree', 'list', '--porcelain')
        .split('\n')
        .filter((l) => l.startsWith('worktree ')).length,
      1,
    );
    const blocked = join(dir, 'blocked');
    const b = spawnSync(process.execPath, [...args.slice(0, -1), blocked], {
      env: { ...env, MOCK_LOGGED_OUT: '1' },
      encoding: 'utf8',
    });
    assert.equal(b.status, 1);
    const report = JSON.parse(readFileSync(join(blocked, 'results.json'), 'utf8'));
    assert.equal(report.cliInvocations, 1);
    assert.equal(report.summary.savingPct, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
