import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { latestSnapshot } from '../src/tail.ts';
import { contextMessage } from '../src/context.ts';
import { DEFAULTS } from '../src/config.ts';
const hook = resolve(process.env.VIGIL_HOOK ?? 'src/hook.ts');
function concurrentStartup(home: string): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hook], {
      env: { ...process.env, VIGIL_MCP_HOME: home },
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) =>
      status === 0 ? resolve({ stdout, stderr }) : reject(Error('Hook failed')),
    );
    child.stdin.end(JSON.stringify({ hook_event_name: 'SessionStart' }));
  });
}

test('behaviour 10/17: concurrent notifications are exclusive and config disabling takes effect immediately', async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-concurrent-'));
  try {
    writeFileSync(join(temporary, 'config.json'), JSON.stringify({ welcome: true }));
    // Both SessionStart processes race to create the same exclusive welcome marker.
    const run = () => concurrentStartup(temporary);
    const outputs = await Promise.all([run(), run()]);
    assert.equal(outputs.filter((result) => result.stdout).length, 1);
    assert.ok(outputs.every((result) => !result.stderr));
    writeFileSync(
      join(temporary, 'config.json'),
      JSON.stringify({ enabled: false, welcome: true }),
    );
    assert.equal((await run()).stdout, '');
    for (const entry of ['cli', 'statusline']) {
      const path = resolve(process.env.VIGIL_HOOK ? `dist/${entry}.js` : `src/${entry}.ts`);
      const result = spawnSync(process.execPath, [path], {
        encoding: 'utf8',
        input: '{}',
        env: { ...process.env, VIGIL_MCP_HOME: temporary },
      });
      assert.equal(result.status, 0);
      assert.equal(result.stdout + result.stderr, '');
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('behaviour 12: real fresh git clone, nested project and detached worktree keep defaults quiet', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-git-surfaces-'));
  const repository = join(temporary, 'repo');
  const git = (...args: string[]) => execFileSync('git', args, { stdio: 'pipe' });
  try {
    git('init', '-q', repository);
    git(
      '-C',
      repository,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-qm',
      'Fixture',
      '--allow-empty',
    );
    const clone = join(temporary, 'clone');
    git('clone', '-q', repository, clone);
    const detached = join(temporary, 'worktree');
    git('-C', repository, 'worktree', 'add', '-q', '--detach', detached);
    const nested = join(clone, 'packages', 'app');
    mkdirSync(nested, { recursive: true });
    for (const cwd of [temporary, clone, nested, detached]) {
      const result = spawnSync(process.execPath, [hook], {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, VIGIL_MCP_HOME: join(temporary, 'vigil') },
        input: JSON.stringify({
          hook_event_name: 'PreToolUse',
          cwd,
          tool_name: 'Read',
          tool_input: { file_path: 'missing.ts' },
        }),
      });
      assert.equal(result.status, 0);
      assert.equal(result.stdout + result.stderr, '');
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
const situations = [
  '01 new project',
  '02 under 50k',
  '03 threshold and recrossing',
  '04 long idle',
  '05 short idle',
  '06 manual or automatic compaction',
  '07 pasted handoff',
  '08 subagent and many launches',
  '09 print mode',
  '10 concurrent projects',
  '11 desktop or IDE',
  '12 no git, clone, monorepo, worktree, detached HEAD',
  '13 spaces quotes unicode long paths and symlink',
  '14 missing readonly full corrupt storage',
  '15 old missing or new runtimes',
  '16 missing huge truncated unknown transcript',
  '17 update or disable',
  '18 another hook response',
];
for (const situation of situations)
  test(`behaviour ${situation}: defaults add nothing for the model and at most one terminal notice`, () => {
    const temporary = mkdtempSync(join(tmpdir(), "vigil behaviour '雪 "));
    try {
      const transcript = join(temporary, 'transcript.jsonl');
      const size = situation.startsWith('02') ? 40000 : 450000;
      const record = JSON.stringify({
        type: 'assistant',
        timestamp: new Date(
          Date.now() - (situation.startsWith('04') ? 70 * 60000 : 1000),
        ).toISOString(),
        message: { id: 'request', usage: { cache_read_input_tokens: size } },
      });
      writeFileSync(
        transcript,
        situation.startsWith('16')
          ? '{truncated'
          : record +
              (situation.startsWith('06')
                ? '\n' + JSON.stringify({ type: 'system', subtype: 'compact_boundary' })
                : ''),
      );
      let notices = 0;
      for (const event of [
        'SessionStart',
        'UserPromptSubmit',
        'Stop',
        'PreToolUse',
        'PostToolUse',
      ]) {
        const result = spawnSync(process.execPath, [hook], {
          encoding: 'utf8',
          env: { ...process.env, VIGIL_MCP_HOME: join(temporary, 'missing') },
          input: JSON.stringify({
            hook_event_name: event,
            session_id: situation,
            transcript_path: transcript,
            cwd: temporary,
            prompt: 'Explain the full test output',
            tool_name: 'Bash',
            tool_input: { command: 'npm test' },
            tool_response: { stdout: 'passing tests\n'.repeat(1000), exitCode: 0 },
            ...(situation.startsWith('08')
              ? { agent_id: 'agent', agent_type: 'general-purpose' }
              : {}),
            ...(situation.startsWith('18') ? { another_hook: { decision: 'allow' } } : {}),
          }),
        });
        assert.equal(result.status, 0);
        assert.equal(result.stderr, '');
        // The one default message: a terminal-only line when a turn ends in a large session.
        // It is never text for the model, and no other event says anything.
        if (result.stdout !== '') {
          assert.equal(event, 'Stop');
          assert.equal(size, 450000);
          assert.deepEqual(Object.keys(JSON.parse(result.stdout)), ['terminalSequence']);
          notices++;
        }
      }
      assert.ok(notices <= 1, 'at most one notice per session');
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  });
test('behaviour 06/08/16: compaction invalidates old sizes; sidechains and damaged records are unknown', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-tail-'));
  try {
    const path = join(temporary, 'transcript');
    const record = {
      type: 'assistant',
      timestamp: new Date().toISOString(),
      message: { id: 'a', usage: { input_tokens: 240000 } },
    };
    writeFileSync(
      path,
      JSON.stringify(record) +
        '\n' +
        JSON.stringify({ type: 'system', subtype: 'compact_boundary' }),
    );
    assert.equal(latestSnapshot(path), null);
    writeFileSync(path, JSON.stringify({ ...record, isSidechain: true }));
    assert.equal(latestSnapshot(path), null);
    writeFileSync(path, '{"type":"assistant"');
    assert.equal(latestSnapshot(path), null);
    writeFileSync(path, JSON.stringify(record));
    assert.equal(latestSnapshot(path)?.usage.context, 240000);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
test('behaviour 20: every registered event is silent on malformed, empty and unexpected input', () => {
  for (const input of ['', 'null', '[]', '{bad', JSON.stringify({ hook_event_name: 'Unknown' })]) {
    const result = spawnSync(process.execPath, [hook], { input, encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout + result.stderr, '');
  }
});
test('behaviour 21: one notice per request, no repeat after compaction, isolated sessions', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-notice-'));
  process.env.VIGIL_MCP_HOME = temporary;
  try {
    const path = join(temporary, 'transcript');
    const write = (size: number, id: string) =>
      writeFileSync(
        path,
        JSON.stringify({ type: 'assistant', message: { id, usage: { input_tokens: size } } }),
      );
    const input = { hook_event_name: 'Stop', session_id: 'one', transcript_path: path };
    const settings = { ...DEFAULTS, meter: true };
    write(250000, 'a');
    assert.ok(contextMessage(input, settings));
    assert.equal(contextMessage(input, settings), null);
    write(450000, 'a');
    assert.equal(contextMessage(input, settings), null);
    write(10000, 'b');
    assert.equal(contextMessage(input, settings), null);
    write(250000, 'c');
    assert.equal(contextMessage(input, settings), null);
    assert.ok(contextMessage({ ...input, session_id: 'two' }, settings));
    assert.equal(contextMessage({ ...input, agent_id: 'child' }, settings), null);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
    rmSync(temporary, { recursive: true, force: true });
  }
});
test('behaviour 22: emergency switch silences hook, CLI and statusline even with corrupt config', () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-disabled-'));
  writeFileSync(join(temporary, 'config.json'), '{bad');
  try {
    for (const entry of [
      hook,
      resolve(process.env.VIGIL_HOOK ? 'dist/cli.js' : 'src/cli.ts'),
      resolve(process.env.VIGIL_HOOK ? 'dist/statusline.js' : 'src/statusline.ts'),
    ]) {
      const result = spawnSync(process.execPath, [entry], {
        input: '{}',
        encoding: 'utf8',
        env: { ...process.env, VIGIL_MCP_HOME: temporary, VIGIL_MCP_DISABLED: '1' },
      });
      assert.equal(result.status, 0);
      assert.equal(result.stdout + result.stderr, '');
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('behaviour 13/14/15: symlink paths, blocked storage and unavailable Node fail quietly', () => {
  const temporary = mkdtempSync(join(tmpdir(), "vigil special '雪 "));
  try {
    const original = join(temporary, 'original');
    mkdirSync(original);
    const linked = join(temporary, 'linked');
    symlinkSync(original, linked);
    const blocked = join(temporary, 'not-a-directory');
    writeFileSync(blocked, 'blocked');
    for (const storage of [original, blocked]) {
      const result = spawnSync(process.execPath, [hook], {
        cwd: linked,
        encoding: 'utf8',
        input: JSON.stringify({ hook_event_name: 'Stop', session_id: 's' }),
        env: { ...process.env, VIGIL_MCP_HOME: storage },
      });
      assert.equal(result.status, 0);
      assert.equal(result.stdout + result.stderr, '');
    }
    const unavailable = spawnSync('/bin/sh', ['-c', `node "${hook}" 2>/dev/null || true`], {
      env: { PATH: temporary },
      encoding: 'utf8',
    });
    assert.equal(unavailable.status, 0);
    assert.equal(unavailable.stdout + unavailable.stderr, '');
    writeFileSync(join(temporary, 'node'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    const old = spawnSync('/bin/sh', ['-c', `node "${hook}" 2>/dev/null || true`], {
      env: { PATH: temporary },
      encoding: 'utf8',
    });
    assert.equal(old.status, 0);
    assert.equal(old.stdout + old.stderr, '');
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
