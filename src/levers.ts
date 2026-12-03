// Aggregate-only analysis. Context exposure and counterfactual ceilings are never savings.
import { distribution, totals, weighted, type History, type Turn } from './usage.ts';
const percent = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 10000) / 100 : null;
const sum = (turns: Turn[]) => turns.reduce((total, turn) => total + weighted(turn), 0);
export const largeRewrite = (turn: Turn) =>
  turn.context >= 50000 && turn.cacheWrite >= turn.context / 2;

export function gapEvidence(turns: Turn[]) {
  const available = turns.filter(
    (turn) => !turn.subagent && turn.context >= 50000 && turn.gap !== null,
  );
  const boundaries = [0, 60000, 300000, 900000, 3600000, 21600000, 86400000, Infinity];
  const bins = boundaries.slice(0, -1).map((lower, index) => {
    const upper = boundaries[index + 1];
    const sample = available.filter((turn) => turn.gap! >= lower && turn.gap! < upper);
    return {
      fromMinutes: lower / 60000,
      toMinutes: Number.isFinite(upper) ? upper / 60000 : null,
      requests: sample.length,
      rewrites: sample.filter(largeRewrite).length,
      rewritePct: percent(sample.filter(largeRewrite).length, sample.length),
      context: distribution(sample.map((turn) => turn.context)),
      writeTokens: totals(sample).cacheWrite,
      readTokens: totals(sample).cacheRead,
    };
  });
  // Require evidence on both sides; a time bucket is a predictor, not an identified cache TTL.
  const threshold =
    boundaries.slice(1, -1).find((gap) => {
      const immediate = bins.find((bin) => bin.fromMinutes === gap / 60000);
      if (!immediate || immediate.requests < 10 || (immediate.rewritePct ?? 0) < 50) return false;
      const before = available.filter((turn) => turn.gap! < gap);
      const after = available.filter((turn) => turn.gap! >= gap);
      return (
        before.length >= 20 &&
        after.length >= 10 &&
        before.filter(largeRewrite).length / before.length <= 0.2 &&
        after.filter(largeRewrite).length / after.length >= 0.5
      );
    }) ?? null;
  return {
    bins,
    thresholdMs: threshold,
    label: 'Observed main-request gaps include tool/model time; not a measured cache lifetime',
  };
}

export function coldShare(turns: Turn[], gap: number | null) {
  const cold =
    gap === null
      ? []
      : turns.filter(
          (turn) => !turn.subagent && largeRewrite(turn) && turn.gap !== null && turn.gap >= gap,
        );
  const writes = cold.reduce((total, turn) => total + turn.cacheWrite, 0);
  return {
    requests: cold.length,
    writeTokens: writes,
    rewriteWeightedSharePct: gap === null ? null : percent(writes * 1.25, sum(turns)),
    allColdRequestSharePct: gap === null ? null : percent(sum(cold), sum(turns)),
    perfectWarmRewriteCeilingPct: gap === null ? null : percent(writes * 1.15, sum(turns)),
  };
}

function contextBands(turns: Turn[]) {
  const boundaries = [0, 50000, 100000, 150000, 200000, 300000, 400000, Infinity];
  return boundaries.slice(0, -1).map((lower, index) => {
    const upper = boundaries[index + 1],
      sample = turns.filter((turn) => turn.context >= lower && turn.context < upper);
    return {
      from: lower,
      to: Number.isFinite(upper) ? upper : null,
      requests: sample.length,
      weightedSharePct: percent(sum(sample), sum(turns)),
      outputTokens: totals(sample).output,
      outputWeightedSharePct: percent(totals(sample).output * 5, sum(turns)),
    };
  });
}

function compactionWindows(history: History) {
  const windows = history.compactions.flatMap((boundary) => {
    const session = history.turns.filter((turn) => turn.session === boundary.session);
    const before = session.filter((turn) => turn.index <= (boundary.index ?? 0)).slice(-20);
    const after = session.filter((turn) => turn.index > (boundary.index ?? 0)).slice(0, 20);
    return before.length === 20 && after.length === 20
      ? [{ before: sum(before), after: sum(after) }]
      : [];
  });
  return {
    completeTwentyTurnPairs: windows.length,
    before: distribution(windows.map((window) => window.before)),
    after: distribution(windows.map((window) => window.after)),
    pairedChangePct: distribution(
      windows
        .filter((window) => window.before > 0)
        .map((window) => (window.after / window.before - 1) * 100),
    ),
    label: 'Observational windows overlap and contain different work; not treatment savings',
  };
}

function subagentSummary(turns: Turn[]) {
  const subagents = turns.filter((turn) => turn.subagent),
    sessions = new Map<number, Turn[]>();
  for (const turn of subagents)
    sessions.set(turn.session, [...(sessions.get(turn.session) ?? []), turn]);
  const first = [...sessions.values()].map((session) => session[0]);
  const cutoff = Date.parse('2026-12-02T00:00:00Z');
  return {
    sessions: sessions.size,
    requests: subagents.length,
    weightedSharePct: percent(sum(subagents), sum(turns)),
    startupContext: distribution(first.map((turn) => turn.context)),
    startupWeightedSharePct: percent(sum(first), sum(turns)),
    turnsPerSession: distribution([...sessions.values()].map((session) => session.length)),
    bands: contextBands(subagents),
    beforeDec2: distribution(
      first.filter((turn) => turn.time < cutoff).map((turn) => turn.context),
    ),
    fromDec2: distribution(first.filter((turn) => turn.time >= cutoff).map((turn) => turn.context)),
    fixedListingInheritance:
      'Unknown: first request can include inherited task context; no causal before/after attribution',
  };
}

export function analyzeLevers(history: History, now = Date.now()) {
  const turns = history.turns,
    gap = gapEvidence(turns),
    week = 7 * 864e5;
  const current = turns.filter((turn) => turn.time <= now && turn.time > now - week);
  const previous = turns.filter((turn) => turn.time <= now - week && turn.time > now - 2 * week);
  const detailed = turns.filter((turn) => typeof turn.thinkingTokens === 'number');
  const fixedCeiling = (tokens: number) =>
    percent(
      turns.reduce(
        (value, turn) =>
          value +
          (turn.input + turn.cacheWrite * 1.25 + turn.cacheRead * 0.1) *
            Math.min(1, tokens / Math.max(1, turn.context)),
        0,
      ),
      sum(turns),
    );
  return {
    coverage: {
      files: history.files,
      requests: turns.length,
      malformed: history.malformed,
      unreadable: history.unreadable,
    },
    weighted: totals(turns),
    contextBands: contextBands(turns),
    gaps: gap,
    cold: coldShare(turns, gap.thresholdMs),
    weeks: {
      current: coldShare(current, gap.thresholdMs),
      previous: coldShare(previous, gap.thresholdMs),
    },
    compaction: compactionWindows(history),
    subagents: subagentSummary(turns),
    replies: {
      outputWeightedSharePct: percent(totals(turns).output * 5, sum(turns)),
      tokenBreakdownRequests: detailed.length,
      thinkingTokens: detailed.length
        ? detailed.reduce((total, turn) => total + turn.thinkingTokens!, 0)
        : null,
      otherOutputTokens: detailed.length
        ? detailed.reduce((total, turn) => total + turn.output - turn.thinkingTokens!, 0)
        : null,
      visibleChars: turns.reduce((total, turn) => total + (turn.visibleChars ?? 0), 0),
      thinkingChars: turns.reduce((total, turn) => total + (turn.thinkingChars ?? 0), 0),
      label:
        'Characters are not tokens. Output includes tool arguments; absent thinking counters stay unknown.',
    },
    fixedCostScenarios: {
      removed15663Pct: fixedCeiling(15663),
      remaining10472Pct: fixedCeiling(10472),
      label:
        'Assumes the same removable listing in every request, including subagents; hypothetical weighted-use change, not measured saving',
    },
  };
}
