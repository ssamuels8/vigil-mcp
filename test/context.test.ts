import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  statSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contextMessage, latestUsage } from '../src/context.ts';
import { DEFAULTS } from '../src/config.ts';
const HOOK = join(import.meta.dirname, '..', process.env.VIGIL_HOOK ?? 'src/hook.ts');
const temp = () => mkdtempSync(join(tmpdir(), 'vigil context '));
function call(home: string, input: unknown, extra = {}) {
  return spawnSync('node', [HOOK], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, VIGIL_MCP_HOME: home, ...extra },
  });
}
const turn = (n: number) =>
  JSON.stringify({
    type: 'assistant',
    message: {
      id: 'request-' + n,
      usage: {
        input_tokens: 10,
        cache_read_input_tokens: n,
        cache_creation_input_tokens: 20,
        output_tokens: 30,
      },
    },
  }) + '\n';

test('context: bounded tail ignores malformed lines and uses last real model request', () => {
  const home = temp(),
    p = join(home, 't.jsonl');
  writeFileSync(
    p,
    turn(200000) +
      'not json\n' +
      JSON.stringify({ type: 'user', message: { usage: { input_tokens: 999 } } }),
  );
  assert.equal(latestUsage(p)?.context, 200030);
  assert.equal(latestUsage(join(home, 'missing')), null);
});
test('hook: defaults do not intercept or nudge, welcome once and opt-out are user-only', () => {
  const home = temp();
  const input = { hook_event_name: 'SessionStart', session_id: 's' };
  const a = call(home, input);
  assert.equal(a.status, 0);
  assert.equal(a.stderr, '');
  assert.equal(a.stdout, '');
  writeFileSync(join(home, 'config.json'), JSON.stringify({ welcome: true }));
  assert.match(call(home, input).stdout, /disable vigil/);
  assert.equal(call(home, input).stdout, '');
  assert.equal(
    call(home, { hook_event_name: 'Stop', transcript_path: '/missing', session_id: 's' }).stdout,
    '',
  );
  assert.equal(
    call(home, {
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'large' },
      tool_response: { stdout: 'x'.repeat(10000) },
    }).stdout,
    '',
  );
  assert.equal(call(temp(), input, { VIGIL_MCP_DISABLED: '1' }).stdout, '');
});
test('hook: opt-in context nudge is once per threshold and never supplies model context or a block', () => {
  const home = temp();
  writeFileSync(join(home, 'config.json'), JSON.stringify({ meter: true, welcome: false }));
  const p = join(home, 'transcript.jsonl');
  writeFileSync(p, turn(250000));
  const input = { hook_event_name: 'Stop', session_id: 'one', transcript_path: p };
  const a = call(home, input);
  assert.equal(a.status, 0);
  assert.deepEqual(Object.keys(JSON.parse(a.stdout)), ['terminalSequence']);
  assert.match(a.stdout, /250k/);
  assert.equal(call(home, input).stdout, '');
  writeFileSync(p, turn(450000));
  assert.match(call(home, input).stdout, /450k/);
  assert.equal(call(home, input).stdout, '');
  assert.equal(call(home, { ...input, stop_hook_active: true, session_id: 'two' }).stdout, '');
});
test('hook: every new event fails silently for corrupt configuration, bad transcript and unwritable storage', () => {
  for (const event of ['SessionStart', 'Stop']) {
    const home = temp();
    writeFileSync(join(home, 'config.json'), '{bad');
    const a = call(home, { hook_event_name: event, session_id: 's', transcript_path: '/missing' });
    assert.equal(a.status, 0);
    assert.equal(a.stdout + a.stderr, '');
    writeFileSync(join(home, 'config.json'), JSON.stringify({ meter: true }));
    mkdirSync(join(home, 'once'));
    symlinkSync('/nonexistent', join(home, 'once', 'bad'));
    const b = call(join(home, 'config.json'), {
      hook_event_name: event,
      session_id: 's',
      transcript_path: '/missing',
    });
    assert.equal(b.status, 0);
    assert.equal(b.stdout + b.stderr, '');
  }
});
test('store: hook-created files and directories are private', () => {
  const home = temp();
  writeFileSync(join(home, 'config.json'), JSON.stringify({ welcome: true }));
  call(home, { hook_event_name: 'SessionStart', session_id: 's' });
  assert.equal(statSync(home).mode & 0o777, 0o700);
  assert.equal(statSync(join(home, 'once')).mode & 0o777, 0o700);
});

test('hook: stalled stdin times out silently with success exit', async () => {
  const { spawn } = await import('node:child_process');
  const r = spawn('node', [HOOK], {
    env: { ...process.env, VIGIL_MCP_HOME: temp() },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  r.stdout.on('data', (x) => (out += x));
  r.stderr.on('data', (x) => (out += x));
  const code = await new Promise<number | null>((resolve) => r.on('close', resolve));
  assert.equal(code, 0);
  assert.equal(out, '');
});

test('notice: on by default from 100k, once per threshold, names /compact, silent below', () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil-notice-'));
  process.env.VIGIL_MCP_HOME = home;
  try {
    const transcript = join(home, 'transcript.jsonl');
    const turn = (id: string, size: number) => {
      writeFileSync(
        transcript,
        JSON.stringify({
          type: 'assistant',
          timestamp: new Date().toISOString(),
          message: { id, usage: { cache_read_input_tokens: size } },
        }),
      );
      return contextMessage(
        { hook_event_name: 'Stop', session_id: 'notice', transcript_path: transcript },
        DEFAULTS,
      );
    };
    assert.equal(turn('a', 90000), null);
    assert.match(turn('b', 120000)!, /120k.*\/compact/);
    assert.equal(turn('c', 130000), null, 'same threshold never twice');
    assert.match(turn('d', 210000)!, /210k/);
    assert.equal(turn('e', 150000), null, 'a lower threshold does not reappear after compaction');
  } finally {
    delete process.env.VIGIL_MCP_HOME;
    rmSync(home, { recursive: true, force: true });
  }
});
