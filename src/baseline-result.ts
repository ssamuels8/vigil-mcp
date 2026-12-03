import { readFileSync } from 'node:fs';
export function baselineResult(path: string, arm = 'normal', before = 57540) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const rows = Array.isArray(data) ? data : data.rows;
  if (!Array.isArray(rows)) throw new Error('Expected baseline results');
  const values = rows
    .filter((r) => r.arm === arm && r.success !== false && !r.failed)
    .map((r) => r.firstContext ?? r.context)
    .filter((n) => typeof n === 'number' && Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b);
  if (!values.length) throw new Error('No successful baseline samples for that arm');
  const current = values[Math.floor(values.length / 2)];
  return {
    before,
    current,
    changeTokens: current - before,
    samples: values.length,
    arm,
    range: [values[0], values.at(-1)],
    label: 'First-request input (includes tiny prompt); not subscription savings',
  };
}

import { join } from 'node:path';
import { home, privateDir, privateWrite } from './store.ts';
export function rememberBaseline(result: ReturnType<typeof baselineResult>) {
  const history = baselineHistory();
  history.push({
    context: result.current,
    samples: result.samples,
    recordedAt: new Date().toISOString(),
  });
  privateWrite(join(privateDir(), 'baseline-history.json'), JSON.stringify(history));

  privateWrite(
    join(privateDir(), 'baseline.json'),
    JSON.stringify({
      context: result.current,
      samples: result.samples,
      recordedAt: new Date().toISOString(),
    }),
  );
}
export function freshBaseline(): number | null {
  try {
    const n = JSON.parse(readFileSync(join(home(), 'baseline.json'), 'utf8')).context;
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export type BaselineRecord = { context: number; samples: number; recordedAt: string };
export function baselineHistory(): BaselineRecord[] {
  try {
    let rows;
    try {
      rows = JSON.parse(readFileSync(join(home(), 'baseline-history.json'), 'utf8'));
    } catch {
      // Older versions saved a dated single record; preserve that measurement without backfilling.
      rows = [JSON.parse(readFileSync(join(home(), 'baseline.json'), 'utf8'))];
    }
    return Array.isArray(rows)
      ? rows.filter(
          (row) =>
            Number.isFinite(row.context) &&
            row.context > 0 &&
            Number.isFinite(Date.parse(row.recordedAt)),
        )
      : [];
  } catch {
    return [];
  }
}
export function weeklyBaselines(now = Date.now()) {
  const week = 7 * 864e5;
  const latest = (from: number, to: number) =>
    baselineHistory()
      .filter((row) => Date.parse(row.recordedAt) > from && Date.parse(row.recordedAt) <= to)
      .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))[0]?.context ?? null;
  return { current: latest(now - week, now), previous: latest(now - 2 * week, now - week) };
}
export function baselineGrowth(current: number) {
  const values = baselineHistory().map((row) => row.context);
  const lowest = values.length ? Math.min(...values) : null;
  return {
    lowestRecorded: lowest,
    growthTokens: lowest === null ? null : current - lowest,
    grownAgain: lowest !== null && current - lowest > Math.max(128, lowest * 0.01),
  };
}
