import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCat } from '../src/cat.ts';
import { CAP_TRIGGER, planCut, renderCut } from '../src/cap.ts';

// Deterministic generated cases: reproducible without a property-testing dependency.
let seed = 24719;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed;
};
test('cat properties: simple quoted filenames round-trip; mutations with effects are rejected', () => {
  for (let i = 0; i < 200; i++) {
    const file = `file ${random() % 10000}.ts`;
    assert.deepEqual(parseCat(`cat "${file}"`), { dir: null, files: [file] });
    for (const suffix of [' | sort', ' > output', ' && rm x', ' &', '; $(touch x)', '\ncat x'])
      assert.equal(parseCat(`cat "${file}"${suffix}`), null);
  }
  for (const c of [
    'cat "a"b.ts',
    "cat 'a'b.ts",
    'cat a && && cat b',
    '&& cat a',
    'cat a &&',
    'cat a;; cat b',
    'cd "" && cat a',
    'cd - && cat a',
  ])
    assert.equal(parseCat(c), null, c);
});
test('cap properties: shortening preserves ends, sizes, line ranges and complete Unicode boundaries', () => {
  for (let i = 0; i < 300; i++) {
    const width = 1 + (random() % 200),
      count = 1 + (random() % 300),
      raw =
        Array.from({ length: count }, (_, j) => `${j}:` + 'x'.repeat(width)).join('\n') +
        (i % 2 ? '\n' : '');
    const c = planCut(raw);
    if (raw.length <= CAP_TRIGGER) {
      assert.equal(c, null);
      continue;
    }
    assert.ok(c);
    assert.ok(raw.startsWith(c.head));
    assert.ok(raw.endsWith(c.tail));
    assert.equal(c.head.length + c.tail.length + c.omitted, raw.length);
    assert.ok(c.omitted > 0);
    const shown = renderCut(c, '/safe/output.txt');
    assert.ok(shown.length < raw.length);
    if (c.lines) {
      const lines = raw.split('\n');
      if (raw.endsWith('\n')) lines.pop();
      assert.equal(c.lines.total, lines.length);
      assert.ok(c.lines.from <= c.lines.to);
      assert.equal(c.head, lines.slice(0, c.lines.from - 1).join('\n') + '\n');
    }
  }
  const c = planCut('a' + '🙂'.repeat(5000))!;
  assert.equal(c.head, Buffer.from(c.head, 'utf8').toString('utf8'));
  assert.equal(c.tail, Buffer.from(c.tail, 'utf8').toString('utf8'));
});
test('cap instructions: apostrophes and shell metacharacters in storage paths are quoted literally', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vigil quote '));
  try {
    const path = join(dir, "Sam's $(not-a-command).txt"),
      raw = Array.from({ length: 800 }, (_, i) => `line ${i} body content`).join('\n');
    writeFileSync(path, raw);
    const c = planCut(raw)!,
      note = renderCut(c, path),
      command = note.match(/full output: (.+?) \(grep/)?.[1];
    assert.ok(command);
    const r = spawnSync('bash', ['-c', command], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`line ${c.lines!.from - 1} body content`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
