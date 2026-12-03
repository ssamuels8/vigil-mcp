import { analyzeLevers } from './levers.ts';
import { summarizeUsage, type History } from './usage.ts';
import { freshBaseline, weeklyBaselines } from './baseline-result.ts';

export function weeklyReport(history: History, now = Date.now()) {
  const usage = summarizeUsage(history, now).weeks;
  const analysis = analyzeLevers(history, now);
  return {
    firstRequestTokens: freshBaseline(),
    above200kWeightedSharePct: usage.current.above200kWeightedSharePct,
    usage,
    baselines: weeklyBaselines(now),
    above200k: {
      current: usage.current.above200kWeightedSharePct,
      previous: usage.previous.above200kWeightedSharePct,
    },
    coldRewrites: {
      current: analysis.weeks.current.rewriteWeightedSharePct,
      previous: analysis.weeks.previous.rewriteWeightedSharePct,
    },
    coverage: analysis.coverage,
    label:
      'Rolling seven days versus prior seven; input 1, write 1.25, read 0.1, output 5. Not subscription weights or savings. Baselines include a tiny prompt; missing dated measurements stay unknown.',
  };
}

const value = (number: number | null, unit: string) =>
  number === null ? 'unknown' : `${number.toLocaleString('en-US')}${unit}`;

export function renderWeekly(report: ReturnType<typeof weeklyReport>): string {
  const comparison = (pair: { current: number | null; previous: number | null }, unit: string) =>
    `${value(pair.current, unit)}; last week ${value(pair.previous, unit)}`;
  return [
    `Before the first word (measured first-request proxy): ${comparison(report.baselines, ' tokens')}.`,
    `Weighted use at 200k+ context: ${comparison(report.above200k, '%')}.`,
    `Weighted use re-writing cold sessions (gap predictor): ${comparison(report.coldRewrites, '%')}.`,
    report.label,
  ].join('\n');
}

export function firstAction(analysis: ReturnType<typeof analyzeLevers>): string {
  if (!analysis.coverage.requests)
    return 'No usable history: the largest lever is unknown.\nRun /vigil:audit to inspect fixed context before changing anything.';
  const choices = [
    {
      share: analysis.weighted.above200kWeightedSharePct ?? 0,
      name: 'sessions at 200k+',
      action:
        'At a verified task boundary, try /compact; compare task success and use. Benefit versus handoff is unproven.',
    },
    {
      share: analysis.cold.rewriteWeightedSharePct ?? 0,
      name: 'cold context rewrites',
      action:
        'Before resuming a large idle session, consider /compact; the net benefit is unproven.',
    },
    {
      share: analysis.replies.outputWeightedSharePct ?? 0,
      name: 'model output (including thinking and tool arguments)',
      action:
        'Run /vigil:levers to inspect the split before testing concise replies; no output policy is applied.',
    },
    {
      share: Math.max(
        0,
        (analysis.contextBands[0]?.weightedSharePct ?? 0) -
          (analysis.contextBands[0]?.outputWeightedSharePct ?? 0),
      ),
      name: 'input in short sessions',
      action:
        'Run /vigil:audit to inspect fixed context; how much can be removed needs a measured baseline.',
    },
  ];
  // Rank exposed use, not treatment effects; these overlapping categories cannot be added.
  const largest = choices.sort((left, right) => right.share - left.share)[0];
  return `Largest candidate: ${largest.name}, ${largest.share}% of weighted use (exposure, not savings).\n${largest.action}`;
}

export function renderLevers(analysis: ReturnType<typeof analyzeLevers>): string {
  return [
    `Session length: ${analysis.weighted.above200kWeightedSharePct ?? 'unknown'}% of weighted use at 200k+; benefit unproven.`,
    `Cold rewrites: ${analysis.cold.rewriteWeightedSharePct ?? 'unknown'}%; perfect warm-cache ceiling ${analysis.cold.perfectWarmRewriteCeilingPct ?? 'unknown'}%.`,
    'Fixed context: measure your setup with a baseline, then /vigil:audit; reference results are not your savings.',
    `Subagents: ${analysis.subagents.weightedSharePct ?? 'unknown'}% overall; ${analysis.subagents.startupWeightedSharePct ?? 'unknown'}% in startup requests.`,
    `Output: ${analysis.replies.outputWeightedSharePct ?? 'unknown'}%; includes thinking and tool arguments.`,
    'Tool caps/outlines: off; extra turns can erase character reductions. Use --json for coverage and details.',
  ].join('\n');
}
