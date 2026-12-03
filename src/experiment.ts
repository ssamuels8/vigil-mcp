// Statistics for paired experiments. Missing/failed runs never become a saving.
export type Run = {
  task: string;
  arm: string;
  repeat: number;
  success: boolean | null;
  failed?: string;
  model?: string;
  costUsd?: number;
  weighted?: number;
  turns?: number;
  input?: number;
  cacheWrite?: number;
  cacheRead?: number;
  output?: number;
};
export function spread(values: number[]) {
  const a = values.filter(Number.isFinite).sort((a, b) => a - b),
    n = a.length,
    mean = n ? a.reduce((x, y) => x + y, 0) / n : null;
  return {
    n,
    min: a[0] ?? null,
    median: n ? (a[Math.floor((n - 1) / 2)] + a[Math.floor(n / 2)]) / 2 : null,
    max: a.at(-1) ?? null,
    mean,
    sd: n > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - mean!) ** 2, 0) / (n - 1)) : null,
  };
}
export function compareRuns(
  rows: Run[],
  control: string,
  treatment: string,
  expectedPairs: number,
) {
  const pairs = rows
    .filter((r) => r.arm === control)
    .flatMap((a) => {
      const b = rows.find((r) => r.arm === treatment && r.task === a.task && r.repeat === a.repeat);
      return b ? [{ a, b }] : [];
    });
  const complete =
    rows.length === expectedPairs * 2 &&
    new Set(rows.map((r) => `${r.task}:${r.repeat}:${r.arm}`)).size === rows.length &&
    new Set(rows.map((r) => r.model).filter(Boolean)).size === 1 &&
    pairs.length === expectedPairs &&
    expectedPairs >= 3 &&
    pairs.every(
      ({ a, b }) =>
        !a.failed &&
        !b.failed &&
        a.costUsd !== undefined &&
        b.costUsd !== undefined &&
        a.model &&
        a.model === b.model,
    );
  const changes = complete
    ? pairs.flatMap(({ a, b }) => (a.costUsd! > 0 ? [(1 - b.costUsd! / a.costUsd!) * 100] : []))
    : [];
  const sum = (arm: string, k: keyof Run) =>
    rows
      .filter((r) => r.arm === arm && !r.failed)
      .reduce((s, r) => s + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0);
  const controlCost = sum(control, 'costUsd');
  const savingPct =
    complete && controlCost > 0 ? (1 - sum(treatment, 'costUsd') / controlCost) * 100 : null;
  const successUnchanged =
    complete && pairs.every(({ a, b }) => a.success === true && b.success === true);
  return {
    control,
    treatment,
    expectedPairs,
    completePairs: pairs.filter(({ a, b }) => !a.failed && !b.failed).length,
    complete,
    savingPct,
    pairedSavingPct: spread(changes),
    successUnchanged,
    pass: savingPct !== null && savingPct >= 20 && successUnchanged,
    arms: Object.fromEntries(
      [control, treatment].map((arm) => [
        arm,
        {
          runs: rows.filter((r) => r.arm === arm).length,
          successes: rows.filter((r) => r.arm === arm && r.success === true && !r.failed).length,
          failures: rows.filter((r) => r.arm === arm && (r.failed || r.success === false)).length,
          costUsd: spread(
            rows.filter((r) => r.arm === arm && !r.failed).map((r) => r.costUsd ?? NaN),
          ),
          turns: sum(arm, 'turns'),
          input: sum(arm, 'input'),
          cacheWrite: sum(arm, 'cacheWrite'),
          cacheRead: sum(arm, 'cacheRead'),
          output: sum(arm, 'output'),
        },
      ]),
    ),
  };
}
