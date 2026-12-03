// Read-only transcript analytics. Never return message text, prompts, filenames, or tool inputs.
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';

export type Usage = {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
  context: number;
};
export type Turn = Usage & {
  thinkingTokens?: number | null;
  visibleChars?: number;
  thinkingChars?: number;
  time: number;
  subagent: boolean;
  session: number;
  index: number;
  gap: number | null;
};
export type Count = { count: number; last: number };
export type History = {
  agentCounts: Map<string, Count>;
  skillCounts: Map<string, Count>;
  unknownAgents: number;
  unknownSkills: number;
  firstTime: number | null;
  lastTime: number | null;
  turns: Turn[];
  compactions: { before: number | null; after: number | null; session?: number; index?: number }[];
  files: number;
  unreadable: number;
  malformed: number;
  toolCounts: Map<string, { count: number; last: number }>;
  /**
   * The folder each session ran in, by session number. Used only to tune a setting per project;
   * never printed, never part of a report.
   */
  folders?: Map<number, string>;
};
export const historyRoot = () => join(homedir(), '.claude', 'projects');
export const weighted = (usage: Omit<Usage, 'context'>) =>
  usage.input + usage.cacheWrite * 1.25 + usage.cacheRead * 0.1 + usage.output * 5;
export function usageOf(usage: any): Usage | null {
  if (!usage || typeof usage !== 'object') return null;
  const keys = [
    'input_tokens',
    'cache_creation_input_tokens',
    'cache_read_input_tokens',
    'output_tokens',
  ];
  if (
    !keys.some((k) => k in usage) ||
    keys.some(
      (k) =>
        k in usage && (typeof usage[k] !== 'number' || !Number.isFinite(usage[k]) || usage[k] < 0),
    )
  )
    return null;
  const [input, cacheWrite, cacheRead, output] = keys.map((k) => usage[k] ?? 0);
  return { input, cacheWrite, cacheRead, output, context: input + cacheWrite + cacheRead };
}
export function distribution(ns: number[]) {
  const a = ns.filter(Number.isFinite).sort((a, b) => a - b);
  const q = (p: number) => (a.length ? a[Math.max(0, Math.ceil(a.length * p) - 1)] : null);
  return { count: a.length, median: q(0.5), p90: q(0.9), min: a[0] ?? null, max: a.at(-1) ?? null };
}
// Counts stay separate from request deduplication: split stream events can add tool calls.
function countTools(history: History, seenTools: Set<string>, message: any, time: number): void {
  for (const c of Array.isArray(message.message.content) ? message.message.content : []) {
    if (
      c.type === 'tool_use' &&
      typeof c.id === 'string' &&
      typeof c.name === 'string' &&
      !seenTools.has(c.id)
    ) {
      seenTools.add(c.id);
      const stat = history.toolCounts.get(c.name) ?? { count: 0, last: 0 };
      stat.count++;
      if (Number.isFinite(time)) stat.last = Math.max(stat.last, time);
      history.toolCounts.set(c.name, stat);
      const agent = c.name === 'Agent' || c.name === 'Task',
        skill = c.name === 'Skill';
      if (agent || skill) {
        // A launch that names no type runs the built-in default agent, never a personal one.
        const key = agent ? (c.input?.subagent_type ?? 'general-purpose') : c.input?.skill;
        if (typeof key === 'string' && key.length) {
          const map = agent ? history.agentCounts : history.skillCounts,
            v = map.get(key) ?? { count: 0, last: 0 };
          v.count++;
          if (Number.isFinite(time)) v.last = Math.max(v.last, time);
          map.set(key, v);
        } else if (agent) history.unknownAgents++;
        else history.unknownSkills++;
      }
    }
  }
}
export async function scanHistory(root = historyRoot()): Promise<History> {
  const history: History = {
    agentCounts: new Map(),
    skillCounts: new Map(),
    unknownAgents: 0,
    unknownSkills: 0,
    firstTime: null,
    lastTime: null,
    turns: [],
    compactions: [],
    files: 0,
    unreadable: 0,
    malformed: 0,
    toolCounts: new Map(),
    folders: new Map(),
  };
  const messages = new Map<string, Turn>();
  const seenTools = new Set<string>();
  let nextSessionId = 0;
  async function walk(dir: string): Promise<void> {
    let es;
    try {
      es = await readdir(dir, { withFileTypes: true });
    } catch {
      history.unreadable++;
      return;
    }
    for (const e of es.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        await walk(p);
        continue;
      }
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue; // never follow symlinks
      history.files++;
      const session = nextSessionId++;
      let index = 0,
        previous: Turn | undefined;
      let pending: History['compactions'][number] | undefined;
      try {
        for await (const line of createInterface({
          input: createReadStream(p),
          crlfDelay: Infinity,
        })) {
          let message;
          try {
            message = JSON.parse(line);
          } catch {
            history.malformed++;
            continue;
          }
          if (typeof message?.cwd === 'string' && !history.folders!.has(session))
            history.folders!.set(session, message.cwd);
          if (message?.type === 'system' && message.subtype === 'compact_boundary') {
            const n = message.compactMetadata?.preTokens;
            pending = {
              session,
              index,
              before: typeof n === 'number' && Number.isFinite(n) ? n : (previous?.context ?? null),
              after: null,
            };
            history.compactions.push(pending);
          }
          if (message?.type !== 'assistant' || !message.message) continue;
          const time = Date.parse(message.timestamp);
          if (Number.isFinite(time)) {
            history.firstTime = Math.min(history.firstTime ?? time, time);
            history.lastTime = Math.max(history.lastTime ?? time, time);
          }
          countTools(history, seenTools, message, time);
          const usage = usageOf(message.message.usage);
          if (!usage || typeof message.message.id !== 'string') continue;
          const blocks = Array.isArray(message.message.content) ? message.message.content : [];
          const visibleChars = blocks.reduce(
            (sum: number, block: any) =>
              sum +
              (block.type === 'text' && typeof block.text === 'string' ? block.text.length : 0),
            0,
          );
          const thinkingChars = blocks.reduce(
            (sum: number, block: any) =>
              sum +
              (block.type === 'thinking' && typeof block.thinking === 'string'
                ? block.thinking.length
                : 0),
            0,
          );
          const detail = message.message.usage?.output_tokens_details;
          const thinking =
            detail?.thinking_tokens ??
            detail?.reasoning_tokens ??
            message.message.usage?.thinking_tokens;
          const thinkingTokens =
            Number.isFinite(thinking) && thinking >= 0 && thinking <= usage.output
              ? thinking
              : null;
          const prior = messages.get(message.message.id);
          if (prior) {
            // keep final counters for split assistant records; never count a request twice
            for (const k of ['input', 'cacheWrite', 'cacheRead', 'output'] as const)
              prior[k] = Math.max(prior[k], usage[k]);
            prior.visibleChars = Math.max(prior.visibleChars ?? 0, visibleChars);
            prior.thinkingChars = Math.max(prior.thinkingChars ?? 0, thinkingChars);
            if (thinkingTokens !== null)
              prior.thinkingTokens = Math.max(prior.thinkingTokens ?? 0, thinkingTokens);
            prior.context = prior.input + prior.cacheWrite + prior.cacheRead;
            continue;
          }
          const turn: Turn = {
            ...usage,
            thinkingTokens,
            visibleChars,
            thinkingChars,
            time,
            session,
            index: ++index,
            subagent:
              p.split(/[\\/]/).includes('subagents') ||
              basename(p).startsWith('agent-') ||
              message.isSidechain === true,
            gap:
              previous && Number.isFinite(time) && Number.isFinite(previous.time)
                ? Math.max(0, time - previous.time)
                : null,
          };
          messages.set(message.message.id, turn);
          history.turns.push(turn);
          previous = turn;
          if (pending) {
            pending.after = turn.context;
            pending = undefined;
          }
        }
      } catch {
        history.unreadable++;
      }
    }
  }
  await walk(root);
  return history;
}
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : null);
export function totals(turns: Turn[]) {
  const t = turns.reduce(
    (a, t) => ({
      input: a.input + t.input,
      cacheWrite: a.cacheWrite + t.cacheWrite,
      cacheRead: a.cacheRead + t.cacheRead,
      output: a.output + t.output,
    }),
    { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 },
  );
  const w = weighted(t);
  return {
    ...t,
    turns: turns.length,
    weighted: w,
    above200kWeightedSharePct: pct(
      turns.filter((t) => t.context >= 200000).reduce((sum, t) => sum + weighted(t), 0),
      w,
    ),
    averageReread: turns.length ? Math.round(t.cacheRead / turns.length) : null,
    weightedSharesPct: {
      input: pct(t.input, w),
      cacheWrite: pct(t.cacheWrite * 1.25, w),
      cacheRead: pct(t.cacheRead * 0.1, w),
      output: pct(t.output * 5, w),
    },
  };
}
export function summarizeUsage(history: History, now = Date.now()) {
  const ts = history.turns,
    all = totals(ts),
    main = ts.filter((t) => !t.subagent),
    sub = ts.filter((t) => t.subagent);
  const sessions = new Map<number, Turn[]>();
  for (const t of main) {
    const a = sessions.get(t.session) ?? [];
    a.push(t);
    sessions.set(t.session, a);
  }
  const ss = [...sessions.values()].sort((a, b) => b.length - a.length),
    long = ss.slice(0, Math.ceil(ss.length * 0.1)).flat();
  const cold = ts.filter((t) => t.context >= 50000 && t.cacheWrite >= t.context * 0.5);
  const week = 7 * 864e5;
  const pairs = history.compactions.flatMap((c) => {
    const before = ts.filter((t) => t.session === c.session && t.index <= (c.index ?? 0)).slice(-5);
    const after = ts.filter((t) => t.session === c.session && t.index > (c.index ?? 0)).slice(0, 5);
    return before.length && after.length
      ? [
          {
            before: totals(before).weighted / before.length,
            after: totals(after).weighted / after.length,
          },
        ]
      : [];
  });
  return {
    files: history.files,
    unreadableFiles: history.unreadable,
    malformedLines: history.malformed,
    totals: all,
    mainSessions: ss.length,
    sessionLength: distribution(ss.map((s) => s.length)),
    landmarks: Object.fromEntries(
      [1, 10, 50, 100, 200].map((n) => [
        n,
        distribution(main.filter((t) => t.index === n).map((t) => t.context)),
      ]),
    ),
    above: Object.fromEntries(
      [50000, 100000, 200000, 400000].map((n) => {
        const a = totals(ts.filter((t) => t.context >= n));
        return [n, { turns: a.turns, weightedSharePct: pct(a.weighted, all.weighted) }];
      }),
    ),
    longestTenPercent: {
      sessions: Math.ceil(ss.length * 0.1),
      weightedSharePct: pct(totals(long).weighted, all.weighted),
      ofMainWeightedPct: pct(totals(long).weighted, totals(main).weighted),
    },
    subagents: {
      ...totals(sub),
      turnSharePct: pct(sub.length, ts.length),
      weightedSharePct: pct(totals(sub).weighted, all.weighted),
      context: distribution(sub.map((t) => t.context)),
    },
    compaction: {
      count: history.compactions.length,
      pairedWindows: pairs.length,
      beforeWeightedPerTurn: distribution(pairs.map((p) => p.before)),
      afterWeightedPerTurn: distribution(pairs.map((p) => p.after)),
      before: distribution(
        history.compactions.flatMap((c) => (c.before === null ? [] : [c.before])),
      ),
      after: distribution(history.compactions.flatMap((c) => (c.after === null ? [] : [c.after]))),
    },
    largeCacheWrites: {
      definition: 'context >= 50k; cache write >= half of input context',
      ...totals(cold),
      weightedSharePct: pct(totals(cold).weighted, all.weighted),
      withGapOver5Minutes: cold.filter((t) => (t.gap ?? 0) > 300000).length,
      withGapOver1Hour: cold.filter((t) => (t.gap ?? 0) > 3600000).length,
    },
    weeks: {
      current: totals(ts.filter((t) => t.time <= now && t.time > now - week)),
      previous: totals(ts.filter((t) => t.time <= now - week && t.time > now - 2 * week)),
    },
  };
}
