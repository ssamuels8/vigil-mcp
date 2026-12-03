import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveHandoff } from '../src/handoff.ts';
import { rememberBaseline, freshBaseline } from '../src/baseline-result.ts';
import { contextMessage } from '../src/context.ts';
import { DEFAULTS } from '../src/config.ts';
test('detailed note includes reasons, locations, commands, ruled-out approaches and paste-only restart', () => {
  process.env.VIGIL_MCP_HOME = mkdtempSync(join(tmpdir(), 'vigil-note-'));
  try {
    const h = saveHandoff({
      goal: 'finish',
      decisions: [{ decision: 'keep API', reason: 'compatibility' }],
      files: [{ path: 'src/a.ts', from: 2, to: 8, change: 'fixed parser' }],
      verification: [{ command: 'npm test', result: 'passed 53 tests' }],
      ruledOut: ['regex-only parse'],
      next: ['review'],
      unverified: ['Linux'],
    });
    const note = readFileSync(h.path, 'utf8');
    for (const x of ['compatibility', 'src/a.ts:2-8', 'npm test', 'regex-only', 'Linux'])
      assert.ok(note.includes(x));
    assert.ok(!h.restart.includes(h.path));
    assert.ok(h.paste.split('\n').length <= 8);
    assert.throws(() =>
      saveHandoff({
        goal: 'x',
        decisions: [],
        files: [{ path: 'a', from: 0, to: 1, change: 'x' }],
        next: [],
        unverified: [],
      }),
    );
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('meter uses only a recorded baseline, can be switched off, and tolerates corrupt metrics', () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil-baseline-'));
  process.env.VIGIL_MCP_HOME = home;
  try {
    assert.equal(freshBaseline(), null);
    rememberBaseline({
      before: 57540,
      current: 60000,
      changeTokens: 2460,
      samples: 3,
      arm: 'normal',
      range: [60000, 60000],
      label: 'sample',
    });
    assert.equal(freshBaseline(), 60000);
    const p = join(home, 't.jsonl');
    writeFileSync(
      p,
      JSON.stringify({
        type: 'assistant',
        message: { usage: { cache_read_input_tokens: 240000 } },
      }),
    );
    const input = { hook_event_name: 'Stop', session_id: 's', transcript_path: p };
    assert.equal(contextMessage(input, { ...DEFAULTS, meter: false }), null);
    assert.match(contextMessage(input, DEFAULTS)!, /4.0 times.*\/compact/);
    writeFileSync(join(home, 'baseline.json'), 'bad');
    assert.equal(freshBaseline(), null);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});

test('baseline history compares recorded weeks and detects setup growth without inventing missing samples', async () => {
  const { baselineGrowth, weeklyBaselines } = await import('../src/baseline-result.ts');
  const home = mkdtempSync(join(tmpdir(), 'vigil-baseline-history-'));
  process.env.VIGIL_MCP_HOME = home;
  try {
    const now = Date.now();
    writeFileSync(
      join(home, 'baseline-history.json'),
      JSON.stringify([
        { context: 57540, samples: 3, recordedAt: new Date(now - 8 * 864e5).toISOString() },
        { context: 41877, samples: 3, recordedAt: new Date(now - 864e5).toISOString() },
      ]),
    );
    assert.deepEqual(weeklyBaselines(now), { current: 41877, previous: 57540 });
    assert.equal(baselineGrowth(42000).grownAgain, false);
    assert.equal(baselineGrowth(45000).grownAgain, true);
    writeFileSync(join(home, 'baseline-history.json'), 'broken');
    assert.deepEqual(weeklyBaselines(now), { current: null, previous: null });
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
test('handoff rejects overlong notes instead of silently losing verification', () => {
  const home = mkdtempSync(join(tmpdir(), 'vigil-note-limit-'));
  process.env.VIGIL_MCP_HOME = home;
  try {
    assert.throws(() =>
      saveHandoff({
        goal: 'g'.repeat(1900),
        decisions: ['d'.repeat(1900)],
        files: [],
        next: [],
        unverified: [],
      }),
    );
  } finally {
    delete process.env.VIGIL_MCP_HOME;
  }
});
