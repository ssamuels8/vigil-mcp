// Works out the auto-compact window that would have cost this person least, from their own past
// sessions. It is a model, not a measurement: it replays each session and asks what the requests
// would have cost if the session had been compacted whenever its context reached a given size.
import { weighted, type History, type Turn } from './usage.ts';

/** Sizes Claude Code accepts start at 100k. Above 400k is where `auto` already compacts. */
export const CANDIDATES = [100_000, 125_000, 150_000, 200_000, 250_000, 300_000, 400_000];
/**
 * Used when there is too little history to model. It compacts near 130k, just above the 100k to
 * 115k where live tests showed the rest of the work costing 21 to 73% less and still passing.
 */
export const DEFAULT_WINDOW = 150_000;
/** Claude Code compacts this far below the window: measured live at 100k (81k) and 150k (130k). */
export const TRIGGER_MARGIN = 20_000;
const MIN_REQUESTS = 300;
const MIN_LONG_SESSIONS = 3;
/** Each compaction loses some detail, so prefer the largest window that is nearly as cheap. */
const NEARLY_AS_CHEAP = 0.05;
/** Output tokens of the request that writes the summary. */
const SUMMARY_OUTPUT = 4_000;
/** The summary is written to the cache once (1.25) where it would have been read (0.1). */
const REWRITE_PENALTY = 1.15;

export type Modelled = { window: number; weighted: number; compactions: number };
export type Choice = {
  window: number;
  basis: 'history' | 'default';
  /** Modelled change in weighted use against leaving Claude Code's default (about 400k), e.g. -0.3. */
  change: number | null;
  compactionsPerSession: number | null;
  sessions: number;
  requests: number;
  table: Modelled[];
};

/** What a compaction keeps on top of the session's start-up context, when history cannot say. */
const KEPT_ABOVE_START = 13_000;

/**
 * How much context a compaction leaves on top of what the session started with. In 61 real
 * compactions from 81k to 978k the session came back at its own start-up size plus about 13k,
 * whatever size it was compacted from. Uses this person's own compactions when there are enough.
 */
function keptAboveStart(history: History, sessions: Turn[][]): number {
  const starts = new Map(sessions.map((s) => [s[0].session, s[0].context]));
  const kept = history.compactions
    .flatMap((c) => {
      const start = c.session === undefined ? undefined : starts.get(c.session);
      return start && c.before && c.after && c.after < c.before ? [c.after - start] : [];
    })
    .sort((x, y) => x - y);
  if (kept.length < 5) return KEPT_ABOVE_START;
  return Math.min(40_000, Math.max(5_000, kept[Math.floor(kept.length / 2)]));
}

function mainSessions(turns: Turn[]): Turn[][] {
  const bySession = new Map<number, Turn[]>();
  for (const turn of turns) {
    if (turn.subagent) continue;
    const list = bySession.get(turn.session);
    if (list) list.push(turn);
    else bySession.set(turn.session, [turn]);
  }
  return [...bySession.values()].map((list) => list.sort((a, b) => a.index - b.index));
}

/** How many of the latest sessions say what a session starts with now. */
const RECENT_SESSIONS = 10;
/** Tokens of room to work between one compaction and the next. */
const ROOM = 60_000;

/** What a session starts with now. It changes when agents, tools or instructions are added. */
function startNow(sessions: Turn[][]): number {
  const firsts = [...sessions]
    .sort((x, y) => x[0].time - y[0].time)
    .slice(-RECENT_SESSIONS)
    .map((s) => s[0].context)
    .filter((n) => n > 0)
    .sort((x, y) => x - y);
  return firsts.length ? firsts[Math.floor(firsts.length / 2)] : 0;
}

/**
 * What one session would cost from here on with compaction at `window`: the same work, but
 * starting from today's start-up size instead of the one it had then.
 */
function replay(
  session: Turn[],
  window: number,
  keptAbove: number,
  start: number,
): { cost: number; compactions: number } {
  const shift = (session[0]?.context ?? 0) - start;
  const after = start + keptAbove;
  let simulated = 0;
  let previous = 0;
  let owedRewrite = 0;
  let cost = 0;
  let compactions = 0;
  for (const turn of session) {
    const context = Math.max(1_000, turn.context - shift);
    const growth = context - previous;
    previous = context;
    // The session grows as it really did. A real compaction (a drop) also brings the model down.
    simulated = Math.min(context, growth >= 0 ? simulated + growth : simulated);
    if (simulated === 0) simulated = context;
    const share = turn.context > 0 ? simulated / turn.context : 1;
    cost += weighted({ ...turn, cacheRead: turn.cacheRead * share }) + owedRewrite;
    owedRewrite = 0;
    if (simulated >= window - TRIGGER_MARGIN) {
      compactions++;
      const kept = Math.min(simulated, after);
      cost += simulated * 0.1 + SUMMARY_OUTPUT * 5;
      owedRewrite = kept * REWRITE_PENALTY;
      simulated = kept;
    }
  }
  return { cost, compactions };
}

export function modelWindows(history: History, candidates = CANDIDATES, kept?: number) {
  const sessions = mainSessions(history.turns);
  const keptAbove = kept ?? keptAboveStart(history, sessions);
  const start = startNow(sessions);
  const table: Modelled[] = candidates.map((window) => {
    let total = 0;
    let compactions = 0;
    for (const session of sessions) {
      const result = replay(session, window, keptAbove, start);
      total += result.cost;
      compactions += result.compactions;
    }
    return { window, weighted: total, compactions };
  });
  // A session comes back from compaction at start-up size plus what was kept, so a window too
  // close to that would compact again at once.
  const floor = start + keptAbove + ROOM + TRIGGER_MARGIN;
  return { sessions, table, floor, keptAbove };
}

/** `current` is the window already in place: it is kept while it is still nearly the cheapest. */
export function chooseWindow(
  history: History,
  current: number | null = null,
  kept?: number,
): Choice {
  const { sessions, table, floor } = modelWindows(history, CANDIDATES, kept);
  const requests = sessions.reduce((n, s) => n + s.length, 0);
  const long = sessions.filter((s) => s.some((turn) => turn.context >= CANDIDATES[0])).length;
  const allowed = table.filter((row) => row.window >= floor);
  // What Claude Code does when left alone: the largest candidate, about where `auto` compacts.
  const untouched = table.at(-1)!.weighted;
  if (requests < MIN_REQUESTS || long < MIN_LONG_SESSIONS || untouched <= 0 || !allowed.length) {
    const window =
      CANDIDATES.find((n) => n >= Math.max(DEFAULT_WINDOW, floor)) ?? CANDIDATES.at(-1)!;
    return {
      window,
      basis: 'default',
      change: null,
      compactionsPerSession: null,
      sessions: sessions.length,
      requests,
      table,
    };
  }
  const cheapest = Math.min(...allowed.map((row) => row.weighted));
  const near = allowed.filter((row) => (row.weighted - cheapest) / untouched <= NEARLY_AS_CHEAP);
  const chosen =
    near.find((row) => row.window === current) ??
    near.reduce((x, y) => (y.window > x.window ? y : x));
  return {
    window: chosen.window,
    basis: 'history',
    change: chosen.weighted / untouched - 1,
    compactionsPerSession: chosen.compactions / sessions.length,
    sessions: sessions.length,
    requests,
    table,
  };
}

export type ProjectChoice = { folder: string; choice: Choice };

/**
 * A window for each project that has enough history of its own and whose best window differs from
 * the person's overall one. Projects differ: one starts every session with 30k of instructions and
 * tools, another with 90k, and the best window moves with that. `current` holds the windows
 * already in place per folder, so a project keeps its window while it is still nearly the cheapest.
 */
export function chooseByProject(
  history: History,
  overall: Choice,
  current: Map<string, number> = new Map(),
): ProjectChoice[] {
  const folders = history.folders;
  if (!folders || overall.basis !== 'history') return [];
  const kept = modelWindows(history).keptAbove;
  const sessionsOf = new Map<string, Set<number>>();
  for (const [session, folder] of folders) {
    const set = sessionsOf.get(folder);
    if (set) set.add(session);
    else sessionsOf.set(folder, new Set([session]));
  }
  const out: ProjectChoice[] = [];
  for (const [folder, sessions] of sessionsOf) {
    const own: History = {
      ...history,
      turns: history.turns.filter((turn) => sessions.has(turn.session)),
      compactions: history.compactions.filter(
        (c) => c.session !== undefined && sessions.has(c.session),
      ),
    };
    const choice = chooseWindow(own, current.get(folder) ?? null, kept);
    if (choice.basis === 'history' && choice.window !== overall.window)
      out.push({ folder, choice });
  }
  return out;
}
