import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanHistory, summarizeUsage, weighted, usageOf } from '../src/usage.ts';

test('usage: counts input context without output, rejects malformed usage', () => {
  assert.deepEqual(
    usageOf({
      input_tokens: 2,
      cache_creation_input_tokens: 10,
      cache_read_input_tokens: 100,
      output_tokens: 3,
    }),
    { input: 2, cacheWrite: 10, cacheRead: 100, output: 3, context: 112 },
  );
  assert.equal(usageOf({ input_tokens: -1 }), null);
  assert.equal(usageOf({ input_tokens: '12' }), null);
  assert.equal(weighted({ input: 2, cacheWrite: 10, cacheRead: 100, output: 3 }), 39.5);
});

test('history: aggregates only numeric metadata, deduplicates messages and streaming fragments', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vigil-usage-'));
  mkdirSync(join(root, 'secret-path', 'subagents'), { recursive: true });
  const row = (id: string, n: number, t: string) => ({
    type: 'assistant',
    timestamp: t,
    message: {
      id,
      content: [{ type: 'text', text: 'PRIVATE SENTINEL' }],
      usage: { input_tokens: 1, cache_read_input_tokens: n, output_tokens: 2 },
    },
  });
  writeFileSync(
    join(root, 'secret-path', 'main.jsonl'),
    [
      row('a', 100, '2026-11-30T12:00:00Z'),
      row('a', 100, '2026-11-30T12:00:00Z'),
      { type: 'system', subtype: 'compact_boundary', compactMetadata: { preTokens: 100 } },
      row('b', 20, '2026-11-30T12:01:00Z'),
      {
        ...row('b', 20, '2026-11-30T12:01:00Z'),
        message: { id: 'b', usage: { output_tokens: 5 } },
      },
    ]
      .map(JSON.stringify as any)
      .join('\n') + '\nmalformed\n',
  );
  writeFileSync(
    join(root, 'secret-path', 'subagents', 'agent-x.jsonl'),
    JSON.stringify(row('c', 50, '2026-11-30T12:00:00Z')),
  );
  const history = await scanHistory(root);
  const s = summarizeUsage(history, Date.parse('2026-12-01T00:00:00Z'));
  assert.equal(s.totals.turns, 3);
  assert.equal(s.totals.cacheRead, 170);
  assert.equal(s.totals.output, 9);
  assert.equal(s.subagents.turns, 1);
  assert.equal(s.compaction.count, 1);
  assert.equal(s.compaction.after.median, 21);
  assert.equal(s.weeks.current.turns, 3);
  assert.equal(s.weeks.previous.turns, 0);
  assert.doesNotMatch(JSON.stringify(s), /PRIVATE|secret-path|agent-x/);
});

test('history: absent roots and empty samples return unknown quantiles, not invented zeros', async () => {
  const s = summarizeUsage(await scanHistory('/nonexistent-vigil-fixture'));
  assert.equal(s.totals.turns, 0);
  assert.equal(s.landmarks['1'].median, null);
  assert.equal(s.longestTenPercent.weightedSharePct, null);
});

test('weekly 200k share is weighted, includes the boundary, and excludes old/future turns', async () => {
  const h = await scanHistory('/nonexistent-vigil-fixture');
  const now = Date.parse('2026-12-02T00:00:00Z');
  const make = (input: number, context: number, time: number) => ({
    input,
    cacheWrite: 0,
    cacheRead: 0,
    output: 0,
    context,
    time,
    session: 0,
    index: 1,
    subagent: false,
    gap: null,
  });
  h.turns = [
    make(100, 200000, now - 1),
    make(300, 199999, now - 1),
    make(999, 300000, now - 8 * 864e5),
    make(999, 300000, now + 1),
  ];
  const s = summarizeUsage(h, now);
  assert.equal(s.weeks.current.above200kWeightedSharePct, 25);
  assert.equal(s.weeks.current.turns, 2);
  h.turns = [];
  assert.equal(summarizeUsage(h, now).weeks.current.above200kWeightedSharePct, null);
});
