import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanHistory, type Turn } from '../src/usage.ts';
import { analyzeLevers } from '../src/levers.ts';
import { weeklyReport, renderWeekly, firstAction } from '../src/reports.ts';

test('weekly report compares dated measurements and observed use without inventing missing weeks', async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'vigil-report-'));
  process.env.VIGIL_MCP_HOME = temporary;
  const now = Date.now();
  try {
    const history = await scanHistory(join(temporary, 'empty'));
    writeFileSync(
      join(temporary, 'baseline.json'),
      JSON.stringify({ context: 41877, recordedAt: new Date(now - 1000).toISOString() }),
    );
    let report = weeklyReport(history, now);
    assert.deepEqual(report.baselines, { current: 41877, previous: null });
    assert.deepEqual(report.coldRewrites, { current: null, previous: null });
    assert.match(renderWeekly(report), /41,877 tokens; last week unknown/);
    writeFileSync(
      join(temporary, 'baseline-history.json'),
      JSON.stringify([
        { context: 57540, recordedAt: new Date(now - 8 * 864e5).toISOString() },
        { context: 41877, recordedAt: new Date(now - 1000).toISOString() },
      ]),
    );
    const request = (cold: boolean, previous: boolean): Turn => ({
      session: 1,
      index: 1,
      time: now - (previous ? 8 * 864e5 : 1000),
      subagent: false,
      gap: cold ? 70 * 60000 : 10000,
      input: 0,
      cacheWrite: cold ? 200000 : 0,
      cacheRead: cold ? 0 : 200000,
      context: 200000,
      output: 100,
    });
    history.turns = [
      ...Array.from({ length: 20 }, () => request(false, false)),
      ...Array.from({ length: 10 }, () => request(true, true)),
    ];
    report = weeklyReport(history, now);
    assert.deepEqual(report.baselines, { current: 41877, previous: 57540 });
    assert.deepEqual(report.above200k, { current: 100, previous: 100 });
    assert.equal(report.coldRewrites.current, 0);
    assert.equal(report.coldRewrites.previous, 99.8);
    assert.equal(renderWeekly(report).split('\n').length, 4);
  } finally {
    delete process.env.VIGIL_MCP_HOME;
    rmSync(temporary, { recursive: true, force: true });
  }
});

test('first action ranks this history, is two lines, and never claims savings', async () => {
  const history = await scanHistory('/nonexistent-vigil-report-fixture');
  const unknown = firstAction(analyzeLevers(history));
  assert.equal(unknown.split('\n').length, 2);
  assert.match(unknown, /unknown.*\nRun \/vigil:audit/);
  const analysis = analyzeLevers(history);
  analysis.coverage.requests = 30;
  analysis.weighted.above200kWeightedSharePct = 90;
  const long = firstAction(analysis);
  assert.equal(long.split('\n').length, 2);
  assert.match(long, /90%.*exposure, not savings.*\n.*\/compact/);
  analysis.replies.outputWeightedSharePct = 95;
  assert.match(firstAction(analysis), /model output.*\nRun \/vigil:levers/);
});
