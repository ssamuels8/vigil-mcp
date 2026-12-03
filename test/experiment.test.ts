import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRuns, spread, type Run } from '../src/experiment.ts';
const rows = (): Run[] =>
  [1, 2, 3].flatMap((repeat) => [
    { task: 'x', arm: 'off', repeat, success: true, model: 'same', costUsd: 1 },
    { task: 'x', arm: 'on', repeat, success: true, model: 'same', costUsd: 0.7 },
  ]);
test('experiment: reports spread and passes only complete matched successful pairs', () => {
  const s = compareRuns(rows(), 'off', 'on', 3);
  assert.equal(s.pass, true);
  assert.ok(Math.abs(s.savingPct! - 30) < 1e-10);
  assert.equal(s.pairedSavingPct.n, 3);
  assert.deepEqual(spread([1, 2, 3]), { n: 3, min: 1, median: 2, max: 3, mean: 2, sd: 1 });
});
test('experiment: partial pairs and model mismatches cannot report savings', () => {
  const r = rows();
  r.pop();
  assert.equal(compareRuns(r, 'off', 'on', 3).savingPct, null);
  const m = rows();
  m[1].model = 'other';
  assert.equal(compareRuns(m, 'off', 'on', 3).savingPct, null);
  const f = rows();
  f[1].failed = 'timeout';
  assert.equal(compareRuns(f, 'off', 'on', 3).savingPct, null);
});
test('experiment: cheaper but unsuccessful or ungraded tasks fail', () => {
  for (const success of [false, null]) {
    const r = rows();
    r[1].success = success;
    assert.equal(compareRuns(r, 'off', 'on', 3).pass, false);
  }
});
