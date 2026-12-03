import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
// @ts-ignore local JS experiment scripts
import { summarizeShared } from '../scripts/shared-session.mjs';
// @ts-ignore local JS experiment scripts
import { prepareProfiles, validateProfiles } from '../scripts/profiles.mjs';
import { treeDigest } from '../src/plans.ts';
const root = resolve('.');
test('shared experiment gates 20% on measured threshold, complete pairs and behavior', () => {
  const rows = [1, 2, 3].flatMap((repeat) =>
    ['continue', 'compact', 'fresh'].map((arm) => ({
      task: 'long',
      arm,
      repeat,
      model: 'same',
      thresholdReached: true,
      success: true,
      costUsd: arm === 'continue' ? 1 : 0.7,
      remainingCostUsd: arm === 'continue' ? 0.5 : 0.2,
    })),
  );
  assert.equal(summarizeShared(rows, 3).wholeTask.fresh.pass, true);
  rows[0].thresholdReached = false;
  assert.equal(summarizeShared(rows, 3).wholeTask.fresh.savingPct, null);
  rows[0].thresholdReached = true;
  rows[1].success = false;
  assert.equal(summarizeShared(rows, 3).wholeTask.compact.pass, false);
});
test('profile preparation excludes history and credentials, applies only the audit delta to copies', () => {
  const temp = mkdtempSync(join(tmpdir(), 'vigil-profiles-'));
  try {
    const source = join(temp, 'source');
    mkdirSync(join(source, 'agents'), { recursive: true });
    mkdirSync(join(source, 'projects'));
    writeFileSync(join(source, 'projects', 'private.jsonl'), 'PRIVATE HISTORY');
    writeFileSync(join(source, '.credentials.json'), 'SECRET');
    const a = join(source, 'agents', 'unused.md');
    writeFileSync(a, '---\nname: unused\ndescription: Example\n---\nBody');
    writeFileSync(join(source, 'agents', 'used.md'), 'used');
    const plan = join(temp, 'plan.json');
    writeFileSync(
      plan,
      JSON.stringify({ moves: [{ from: a, kind: 'agent', scope: 'user', digest: treeDigest(a) }] }),
    );
    const out = join(temp, 'profiles');
    prepareProfiles(source, plan, out);
    validateProfiles(out);
    assert.ok(existsSync(a));
    assert.ok(existsSync(join(out, 'normal', 'agents', 'unused.md')));
    assert.ok(!existsSync(join(out, 'lighter', 'agents', 'unused.md')));
    assert.ok(!existsSync(join(out, 'normal', 'projects')));
    assert.ok(!existsSync(join(out, 'normal', '.credentials.json')));
    writeFileSync(join(out, 'normal', 'agents', 'used.md'), 'changed');
    assert.throws(() => validateProfiles(out));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
test('shared runner dry-run makes no calls; mock live branches restore one checkpoint and charge handoff/compact', () => {
  const temp = mkdtempSync(join(tmpdir(), 'vigil-shared-test-'));
  try {
    const repo = join(temp, 'repo'),
      bin = join(temp, 'bin'),
      out = join(temp, 'out');
    mkdirSync(repo);
    mkdirSync(bin);
    execFileSync('git', ['init', '-q', repo]);
    writeFileSync(join(repo, 'value'), 'base');
    execFileSync('git', ['-C', repo, 'add', '.']);
    execFileSync('git', [
      '-C',
      repo,
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-qm',
      'fixture',
    ]);
    const fake = `#!/usr/bin/env node
const fs=require('fs'),crypto=require('crypto'),a=process.argv.slice(2),get=k=>a[a.indexOf(k)+1];
const fork=a.includes('--fork-session'),prompt=get('-p'),old=a.includes('--resume')?get('--resume'):null,id=!old||fork?crypto.randomUUID():old;
const file=process.env.MOCK_STATE,db=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{};if(fork&&!db[old])process.exit(8);
const prior=old?db[old]:0;db[id]=prior+1;fs.writeFileSync(file,JSON.stringify(db));
const value=fs.readFileSync('value','utf8');if(fork&&value!=='checkpoint')process.exit(9);
const note=prompt.startsWith('Write only'),compact=prompt.startsWith('/compact');
const cf=file+'.cost',cd=fs.existsSync(cf)?JSON.parse(fs.readFileSync(cf)):{};cd[id]=(old?cd[old]||0:0)+(note?.03:compact?.02:.01);fs.writeFileSync(cf,JSON.stringify(cd)); // like the real CLI: a running total, carried through resume and fork
if(prompt==='prefix')fs.writeFileSync('value','checkpoint');else if(!note&&!compact)fs.writeFileSync('value','done');
const u={input_tokens:200001,cache_creation_input_tokens:0,cache_read_input_tokens:0,output_tokens:10};
if(compact)console.log(JSON.stringify({type:'system',subtype:'compact_boundary'}));
if(process.env.CLAUDE_CONFIG_DIR)console.log(JSON.stringify({type:'system',subtype:'init',agents:process.env.CLAUDE_CONFIG_DIR.endsWith('/normal')?['unused']:[],skills:[],plugins:[],mcp_servers:[]}));
console.log(JSON.stringify({type:'assistant',message:{id:crypto.randomUUID(),usage:u}}));
console.log(JSON.stringify({type:'result',session_id:id,is_error:false,usage:u,total_cost_usd:cd[id],num_turns:1,modelUsage:{'mock-model':u},result:'Goal: complete the features. Files: value. Verification: pending. Next: finish and check.'}));
`;
    writeFileSync(join(bin, 'claude'), fake, { mode: 0o700 });
    const spec = join(temp, 'tasks.json');
    writeFileSync(
      spec,
      JSON.stringify({
        setup: 'true',
        prefix: Array(12).fill('prefix'),
        minPrefix: 12,
        remaining: ['finish'],
        check: 'test "$(cat value)" = done',
      }),
    );
    const args = ['scripts/paired.mjs', '--shared', '--repo', repo, '--tasks', spec, '--out', out];
    const env = {
      ...process.env,
      PATH: bin + ':' + process.env.PATH,
      MOCK_STATE: join(temp, 'state'),
    };
    const dry = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8' });
    assert.equal(dry.status, 0, dry.stderr);
    assert.ok(!existsSync(out));
    assert.ok(!existsSync(env.MOCK_STATE));
    assert.equal(JSON.parse(dry.stdout).plannedSessions, 15);
    const live = spawnSync(process.execPath, [...args, '--run'], {
      cwd: root,
      env,
      encoding: 'utf8',
    });
    assert.equal(live.status, 0, live.stderr);
    const result = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    assert.equal(result.sessionsStarted, 15);
    assert.equal(result.rows.length, 9);
    assert.ok(result.rows.every((r: any) => r.success));
    for (const repeat of [1, 2, 3]) {
      const rows = result.rows.filter((r: any) => r.repeat === repeat);
      assert.equal(new Set(rows.map((r: any) => r.checkpointHash)).size, 1);
      assert.equal(new Set(rows.map((r: any) => r.seedSession)).size, 1);
      assert.ok(
        rows.find((r: any) => r.arm === 'fresh').remainingCostUsd >
          rows.find((r: any) => r.arm === 'continue').remainingCostUsd,
      );
    }
    assert.equal(readFileSync(join(repo, 'value'), 'utf8'), 'base');
    const configSource = join(temp, 'configuration');
    mkdirSync(join(configSource, 'agents'), { recursive: true });
    const agent = join(configSource, 'agents', 'unused.md');
    writeFileSync(agent, '---\nname: unused\ndescription: helper\n---');
    const manifest = join(temp, 'manifest.json');
    writeFileSync(
      manifest,
      JSON.stringify({
        moves: [{ from: agent, digest: treeDigest(agent), scope: 'user', kind: 'agent' }],
      }),
    );
    const profiles = join(temp, 'profiles');
    prepareProfiles(configSource, manifest, profiles);
    const ref = join(temp, 'reference.json');
    writeFileSync(
      ref,
      JSON.stringify([{ arm: 'normal', agents: 1, skills: 0, plugins: 0, mcp: 0 }]),
    );
    const setupOut = join(temp, 'setup-out');
    const setup = spawnSync(
      process.execPath,
      [
        'scripts/paired.mjs',
        '--setup-compare',
        '--repo',
        repo,
        '--tasks',
        spec,
        '--profiles',
        profiles,
        '--reference',
        ref,
        '--out',
        setupOut,
        '--run',
      ],
      { cwd: root, env, encoding: 'utf8' },
    );
    assert.equal(setup.status, 0, setup.stderr);
    const sr = JSON.parse(readFileSync(join(setupOut, 'results.json'), 'utf8'));
    assert.equal(sr.sessionsStarted, 6);
    assert.equal(sr.rows.length, 6);
    assert.ok(sr.rows.every((r: any) => r.success && r.thresholdReached));
    assert.equal(sr.summary.wholeTask.lighter.successUnchanged, true);
    assert.equal(JSON.parse(readFileSync(join(setupOut, '1-normal.check.json'), 'utf8')).status, 0);
    writeFileSync(
      ref,
      JSON.stringify([{ arm: 'normal', agents: 2, skills: 0, plugins: 0, mcp: 0 }]),
    );
    const badOut = join(temp, 'bad-out');
    const bad = spawnSync(
      process.execPath,
      [
        'scripts/paired.mjs',
        '--setup-compare',
        '--repo',
        repo,
        '--tasks',
        spec,
        '--profiles',
        profiles,
        '--reference',
        ref,
        '--out',
        badOut,
        '--run',
      ],
      { cwd: root, env, encoding: 'utf8' },
    );
    assert.equal(bad.status, 1);
    const br = JSON.parse(readFileSync(join(badOut, 'results.json'), 'utf8'));
    assert.equal(br.calls, 1);
    assert.equal(br.summary.wholeTask.lighter.savingPct, null);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test('cold experiment prints a bounded plan without touching Express or starting sessions', () => {
  const result = spawnSync(
    process.execPath,
    ['scripts/paired.mjs', '--cold', '--idle-minutes', '61'],
    { cwd: root, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.plannedSessions, 12);
  assert.equal(plan.maxPrompts, 129);
  assert.equal(plan.totalIdleMinutes, 366);
  assert.equal(plan.maxPromptUsd, 2);
});
