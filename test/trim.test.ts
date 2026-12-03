import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldTrim, trim } from '../src/trim.ts';

const noise = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => `  ok test_${from + i} passed in 3ms`);

test('trim: short output is untouched', () => {
  const raw = noise(40).join('\n') + '\n';
  assert.deepEqual(trim(raw), { text: raw, trimmed: false, totalLines: 40, keptLines: 40 });
});

test('trim: keeps start, end, and errors with context', () => {
  const lines = [
    '> app@1.0.0 test',
    ...noise(200),
    'FAIL src/cart.test.ts > totals',
    '  AssertionError: expected 3 to equal 4',
    '    at src/cart.test.ts:12:5',
    '  second context line',
    ...noise(200, 200),
    'Tests: 1 failed, 400 passed',
  ];
  const t = trim(lines.join('\n') + '\n');
  assert.equal(t.trimmed, true);
  assert.equal(t.totalLines, 406);
  assert.ok(t.keptLines < 40, `kept ${t.keptLines}`);
  for (const must of [
    '> app@1.0.0 test',
    'FAIL src/cart.test.ts > totals',
    'AssertionError: expected 3 to equal 4',
    'at src/cart.test.ts:12:5',
    'Tests: 1 failed, 400 passed',
  ]) {
    assert.ok(t.text.includes(must), must);
  }
  assert.match(t.text, /… \[\d+ lines omitted\]/);
  assert.match(t.text, /\[Vigil: \d+ of 406 lines shown/);
  assert.ok(!t.text.includes('test_100 passed'));
});

test('trim: "0 errors" lines are not treated as errors', () => {
  const lines = [...noise(100), 'lint: 0 errors, 0 warnings', ...noise(100, 100)];
  const t = trim(lines.join('\n'));
  assert.ok(!t.text.includes('lint: 0 errors'));
});

test('trim: output that is mostly errors is delivered whole', () => {
  const raw = Array.from(
    { length: 200 },
    (_, i) => `src/a.ts(${i},1): error TS2304: Cannot find name 'x${i}'.`,
  ).join('\n');
  assert.equal(trim(raw).trimmed, false);
});

test('shouldTrim: only single, simple, known-noisy commands', () => {
  for (const yes of [
    'npm test',
    'npm run build',
    'CI=1 pnpm install',
    'npx vitest run',
    'pytest -q tests/',
    'cargo build --release',
    'go test ./...',
    'pip install -r requirements.txt',
    'cd app && npm test',
  ]) {
    assert.equal(shouldTrim(yes), true, yes);
  }
  for (const no of [
    'ls -la',
    'git status',
    'npm test | tail -20',
    'npm test > out.txt',
    'VIGIL_RAW=1 npm test',
    'cd app && VIGIL_RAW=1 npm test',
    'echo $(npm test)',
    'npm test; echo done',
    'npm run dev &',
    'cat package.json',
  ]) {
    assert.equal(shouldTrim(no), false, no);
  }
});

test('hook: trims a noisy command after it ran, keeping its errors', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, readFileSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = mkdtempSync(join(tmpdir(), 'vigil-trim-'));
  writeFileSync(join(home, 'config.json'), JSON.stringify({ cap: true }));
  const hookPath = join(import.meta.dirname, '..', process.env.VIGIL_HOOK ?? 'src/hook.ts');
  const stdout =
    [...noise(300), 'error TS2304: Cannot find name x', ...noise(300, 300), 'Found 1 error.'].join(
      '\n',
    ) + '\n';
  const call = (command: string) => {
    const r = spawnSync('node', [hookPath], {
      input: JSON.stringify({
        session_id: 's',
        hook_event_name: 'PostToolUse',
        tool_name: 'Bash',
        cwd: home,
        tool_input: { command },
        tool_response: { stdout, stderr: '', interrupted: false, isImage: false },
      }),
      encoding: 'utf8',
      env: { ...process.env, VIGIL_MCP_HOME: home },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  const out = call('npm run build');
  assert.equal(out.hookEventName, 'PostToolUse');
  assert.deepEqual(Object.keys(out.updatedToolOutput), [
    'stdout',
    'stderr',
    'interrupted',
    'isImage',
  ]);
  assert.ok(out.updatedToolOutput.stdout.includes('error TS2304'));
  assert.ok(out.updatedToolOutput.stdout.length < stdout.length / 5);
  // any other command with large output gets the plain cap: start, end, full copy saved
  assert.match(
    call('generate-report').updatedToolOutput.stdout,
    /To see part of the full output: sed -n /,
  );
  assert.equal(call('VIGIL_RAW=1 npm run build'), null);
  const ledger = readFileSync(join(home, 'ledger.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.deepEqual(
    ledger.map((e) => e.kind),
    ['trim', 'trim'],
  );
  assert.equal(ledger[0].raw, stdout.length);
});
