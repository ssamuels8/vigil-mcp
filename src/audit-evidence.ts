import { readFileSync } from 'node:fs';
import type { Item } from './inventory.ts';
export const AGENT_CALIBRATION = 15663 / 19268;
export type AuditOptions = { measurements?: string; skillBudgetChars?: number };
export function readAblations(path?: string): Map<string, number> {
  const costs = new Map<string, number>();
  if (!path) return costs;
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const rows = Array.isArray(data) ? data : data.rows;
  if (!Array.isArray(rows)) throw Error('Expected ablation rows');
  const valid = rows.filter(
    (row) =>
      row.success !== false &&
      !row.failed &&
      Number.isFinite(row.context ?? row.firstContext) &&
      (row.context ?? row.firstContext) > 0,
  );
  const normal = valid.find((row) => row.arm === 'normal');
  if (!normal) throw Error('Missing normal ablation');
  const baseline = normal.context ?? normal.firstContext;
  for (const row of valid)
    if (typeof row.arm === 'string')
      costs.set(row.arm, baseline - (row.context ?? row.firstContext));
  return costs;
}
const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
export function componentAction(item: Item): string | null {
  if (item.kind === 'plugin')
    return `claude plugin disable ${quote(item.name)} --scope ${item.settingScope ?? 'user'}`;
  if (item.kind === 'MCP') return `/mcp — toggle ${JSON.stringify(item.name)} off in this project`;
  return null;
}
export function calibratedTokens(item: Item): number | null {
  if (item.estimatedTokens === null) return null;
  return item.kind === 'agent'
    ? Math.round(item.estimatedTokens * AGENT_CALIBRATION)
    : item.estimatedTokens;
}
export function skillBudget(items: Item[], requested?: number) {
  const skills = items.filter((item) => item.kind === 'skill' && (item.estimatedTokens ?? 0) > 0);
  const namesOnly = skills.reduce((sum, item) => sum + Math.ceil(item.name.length / 4) + 4, 0);
  const full = skills.reduce((sum, item) => sum + item.estimatedTokens!, 0);
  const explicit = requested ?? Number(process.env.SLASH_COMMAND_TOOL_CHAR_BUDGET);
  const budgetChars = Number.isFinite(explicit) && explicit > 0 ? explicit : null;
  return {
    namesOnlyTokens: namesOnly,
    fullDescriptionTokens: full,
    budgetChars,
    estimatedLoadedTokens:
      budgetChars === null ? null : Math.max(namesOnly, Math.min(full, Math.ceil(budgetChars / 4))),
    label:
      'All names remain; least-used descriptions may be dropped. Supply the actual character budget; otherwise show a range, not a loaded total.',
  };
}
