import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test('cap replay matches later reads to prior cut outputs, counting each output once', () => {
  const root = mkdtempSync(join(tmpdir(), 'vigil-readback-'));
  const paths = ['first', 'second'].map(
    (name) => `/PRIVATE_SENTINEL/.vigil-mcp/outputs/0123456789abcdef/${name}.txt`,
  );
  const cut = (path: string) => ({
    type: 'user',
    message: {
      content: [{ type: 'tool_result', content: `[Vigil: characters not shown; read '${path}']` }],
    },
  });
  const read = (path: string) => ({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: path } }] },
  });
  try {
    writeFileSync(
      join(root, 'fixture.jsonl'),
      [read(paths[1]), cut(paths[0]), cut(paths[1]), read(paths[0]), read(paths[0])]
        .map((row) => JSON.stringify(row))
        .join('\n'),
    );
    const result = spawnSync(
      process.execPath,
      [resolve('scripts/scan/replay-cap.mjs'), resolve('src')],
      { encoding: 'utf8', env: { ...process.env, VIGIL_SCAN_ROOT: root } },
    );
    assert.equal(result.status, 0);
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_SENTINEL/);
    const totals = JSON.parse(result.stdout.trim().split('\n').at(-1)!);
    assert.equal(totals.identifiedCutOutputs, 2);
    assert.equal(totals.matchedCutOutputs, 1);
    assert.equal(totals.matchedReadBackAttempts, 2);
    assert.equal(totals.matchedOutputReadBackRate, 0.5);
    assert.equal(totals.hypotheticalReadBackRate, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('all history scanners: private text, custom names, filenames and errors never reach output', () => {
  const root = mkdtempSync(join(tmpdir(), 'PRIVATE_SENTINEL-')),
    base = resolve(import.meta.dirname, '..');
  const messages = [
    {
      type: 'assistant',
      timestamp: 'PRIVATE_SENTINEL',
      message: {
        id: 'm',
        usage: { input_tokens: 10 },
        content: [
          { type: 'tool_use', id: 't', name: '/PRIVATE_SENTINEL', input: {} },
          { type: 'tool_use', id: 'b', name: 'Bash', input: { command: '/PRIVATE_SENTINEL' } },
        ],
      },
    },
    {
      type: 'user',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 't', content: 'PRIVATE_SENTINEL' },
          { type: 'tool_result', tool_use_id: 'b', content: 'PRIVATE_SENTINEL' },
        ],
      },
    },
  ];
  writeFileSync(
    join(root, 'PRIVATE_SENTINEL.jsonl'),
    messages.map((x) => JSON.stringify(x)).join('\n'),
  );
  for (const name of [
    'context.mjs',
    'levers.mjs',
    'languages.mjs',
    'usage-total.cjs',
    'reads.cjs',
    'by-tool.cjs',
    'cat-sed.mjs',
    'cat-coverage.mjs',
    'replay-trim.mjs',
    'replay-cap.mjs',
  ]) {
    const args = [
      join(base, 'scripts', 'scan', name),
      name === 'replay-trim.mjs'
        ? join(base, 'src', 'trim.ts')
        : name === 'cat-coverage.mjs'
          ? join(base, 'src', 'cat.ts')
          : join(base, 'src'),
    ];
    const r = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      env: { ...process.env, VIGIL_SCAN_ROOT: root },
    });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.doesNotMatch(r.stdout + r.stderr, /PRIVATE_SENTINEL/, name);
    const missing = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      env: { ...process.env, VIGIL_SCAN_ROOT: join(root, 'PRIVATE_SENTINEL-missing') },
    });
    assert.doesNotMatch(missing.stdout + missing.stderr, /PRIVATE_SENTINEL/, name);
  }
});
