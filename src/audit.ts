import {
  readAblations,
  calibratedTokens,
  skillBudget,
  componentAction,
  AGENT_CALIBRATION,
  type AuditOptions,
} from './audit-evidence.ts';
import { analyzeLevers } from './levers.ts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scanHistory, summarizeUsage } from './usage.ts';
import { inventory, type Item, AGENT_OVERHEAD } from './inventory.ts';
export type AuditRow = Item & {
  observedCalls: number | null;
  daysSinceObservedUse: number | null;
  weeklyTokens: number | null;
  eligible: boolean;
  ambiguous: boolean;
  measuredTokens: number | null;
  disableCommand: string | null;
};
export async function audit(cwd = process.cwd(), userHome = homedir(), options: AuditOptions = {}) {
  const measurements = readAblations(options.measurements);
  const h = await scanHistory(join(userHome, '.claude', 'projects')),
    s = summarizeUsage(h),
    items = inventory(cwd, userHome);
  const days =
    h.firstTime !== null && h.lastTime !== null
      ? Math.max(1, Math.ceil((h.lastTime - h.firstTime) / 864e5))
      : 0;
  const rows: AuditRow[] = items
    .map((r) => {
      const map =
        r.kind === 'agent'
          ? h.agentCounts
          : r.kind === 'skill'
            ? h.skillCounts
            : r.kind === 'MCP'
              ? h.toolCounts
              : null;
      const observed = map
        ? [...map]
            .filter(([key]) =>
              r.aliases.some((a) => (r.kind === 'MCP' ? key.startsWith(a) : key === a)),
            )
            .map(([, v]) => v)
        : [];
      const count = map ? observed.reduce((n, x) => n + x.count, 0) : null,
        last = Math.max(0, ...observed.map((x) => x.last));
      const ambiguous = items.some(
        (x) => x !== r && x.kind === r.kind && x.aliases.some((a) => r.aliases.includes(a)),
      );
      const complete =
        h.files > 0 &&
        days > 0 &&
        h.unreadable === 0 &&
        h.malformed === 0 &&
        (r.kind === 'agent' ? h.unknownAgents === 0 : h.unknownSkills === 0);
      return {
        ...r,
        estimatedTokens: calibratedTokens(r),
        measuredTokens:
          r.kind === 'plugin' ? (measurements.get('without ' + r.name) ?? null) : null,
        disableCommand: componentAction(r),
        observedCalls: count,
        daysSinceObservedUse: last ? Math.max(0, Math.floor((Date.now() - last) / 864e5)) : null,
        weeklyTokens:
          r.estimatedTokens === null ? null : (calibratedTokens(r) ?? 0) * s.weeks.current.turns,
        ambiguous,
        eligible:
          complete &&
          !ambiguous &&
          r.valid &&
          count === 0 &&
          (r.kind === 'agent' || r.kind === 'skill') &&
          (r.scope === 'user' || r.scope === 'project') &&
          (r.estimatedTokens ?? 0) > 0 &&
          !/[\\/]skills[\\/]synced[\\/]/.test(r.path ?? ''),
      }; // synced skills are managed by the app, never moved
    })
    .sort(
      (a, b) =>
        (b.measuredTokens ?? b.estimatedTokens ?? -1) -
        (a.measuredTokens ?? a.estimatedTokens ?? -1),
    );
  const unused = rows.filter(
    (r) =>
      r.kind === 'agent' && r.observedCalls === 0 && r.valid && !r.ambiguous && r.scope === 'user',
  );
  return {
    weeks: s.weeks,
    skillListing: skillBudget(rows, options.skillBudgetChars),
    measuredGroups: Object.fromEntries(
      [...measurements].filter(([key]) =>
        [
          'without MCP servers',
          'without plugins and MCP servers',
          'without selected plugins and MCP servers',
          'bare (project settings only)',
        ].includes(key),
      ),
    ),
    subagentStartup: analyzeLevers(h).subagents,
    scopeAdvice:
      'Disable at user scope and enable with --scope local only in projects that need the plugin. Commands are printed, never run.',
    coverage: {
      files: h.files,
      unreadable: h.unreadable,
      malformed: h.malformed,
      days,
      unknownAgentLaunches: h.unknownAgents,
      unknownSkillCalls: h.unknownSkills,
    },
    rows,
    totalEstimatedTokens: rows.reduce((n, r) => n + (r.estimatedTokens ?? 0), 0),
    unknownCosts: rows.filter((r) => r.estimatedTokens === null).length,
    unusedAgents: {
      count: unused.length,
      tokens: unused.reduce((n, r) => n + (r.estimatedTokens ?? 0), 0),
    },
    calibration: {
      charactersPerToken: 4,
      agentOverhead: AGENT_OVERHEAD,
      targetResidual: 15663,
      agentScale: AGENT_CALIBRATION,
      originalEstimate: 19268,
      originalErrorPct: (19268 / 15663 - 1) * 100,
      fittedAggregateErrorPct: 0,
      attribution:
        'Fit to one applied plan, including ten skills; zero in-sample error is not independent validation',
    },
    note: 'Full-listing estimates are upper bounds when skill descriptions are budgeted. Measured component deltas overlap component listings and must not be summed. Subagent listing inheritance is unverified. No settings changed.',
  };
}
const short = (s: string) => (s.length > 48 ? s.slice(0, 45) + '…' : s);
export function renderAudit(a: Awaited<ReturnType<typeof audit>>, all = false): string {
  const top = all ? a.rows : a.rows.slice(0, 10);
  return (
    [
      `Vigil: ~${a.totalEstimatedTokens.toLocaleString('en-US')} full-listing tokens/turn (upper bound); ${a.unknownCosts} costs unknown (estimates).`,
      `Subagents: ${a.subagentStartup.sessions} launches; first-request median ${a.subagentStartup.startupContext.median ?? 'unknown'} tokens; ${a.subagentStartup.startupWeightedSharePct ?? 'unknown'}% of weighted use in startup requests. Listing inheritance is unverified.`,
      ...top.map(
        (r) =>
          `${short(r.name)}: ${r.measuredTokens !== null ? r.measuredTokens + '/turn measured' : r.estimatedTokens === null ? 'cost unknown' : '~' + r.estimatedTokens + '/turn'}; ${r.weeklyTokens === null ? 'week unknown' : '~' + r.weeklyTokens + '/week'}; ${r.observedCalls === null ? 'use unknown' : r.observedCalls + ' uses'}; last ${r.daysSinceObservedUse === null ? 'unknown' : r.daysSinceObservedUse + 'd ago'}`,
      ),
      `${a.unusedAgents.count} user agents no named use in ${a.coverage.days} days (${a.coverage.unknownAgentLaunches} unknown launches): ~${a.unusedAgents.tokens}/turn. --all lists more; --plan prepares undoable moves.`,
    ].join('\n') +
    (all
      ? '\n' +
        a.rows
          .filter((row) => row.disableCommand)
          .map((row) => `${row.name}: ${row.disableCommand}`)
          .join('\n')
      : '')
  );
}
