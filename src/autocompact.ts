// Applies the chosen auto-compact window to Claude Code's own setting, `autoCompactWindow`, so that
// installing the plugin is all a person has to do. It changes that one key and nothing else, keeps
// what was there before, never overrides a value the person set themselves, and can be undone.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { home, privateDir, privateWrite } from './store.ts';
import type { Choice } from './optimal.ts';

const KEY = 'autoCompactWindow';
export const RECHECK_MS = 24 * 60 * 60 * 1000;

export type ProjectRecord = { applied: number; had: boolean; value: unknown; created: boolean };

export type State = {
  /** The value this plugin last wrote, or null if it has written nothing. */
  applied: number | null;
  /** What the key held before the first write, so undo is exact. */
  previous: { had: boolean; value: unknown } | null;
  /** Switched off by the person: never write again until switched back on. */
  off: boolean;
  checkedAt: number;
  /** A one-line message still to be shown once at the next session start. */
  notice: string | null;
  /** The one-time line about unused agents has been queued. It is never repeated. */
  hinted: boolean;
  /**
   * Windows written for single projects, by folder, in that project's personal settings file
   * (`.claude/settings.local.json`), with what is needed to put each back exactly.
   */
  projects: Record<string, ProjectRecord>;
  choice: Pick<Choice, 'window' | 'basis' | 'change' | 'sessions' | 'requests'> | null;
  outcome: string;
};

const EMPTY: State = {
  applied: null,
  previous: null,
  off: false,
  checkedAt: 0,
  notice: null,
  hinted: false,
  projects: {},
  choice: null,
  outcome: 'not checked yet',
};

const statePath = () => join(home(), 'autocompact.json');

export function readState(): State {
  try {
    return { ...EMPTY, ...JSON.parse(readFileSync(statePath(), 'utf8')) };
  } catch {
    return { ...EMPTY };
  }
}

export function writeState(state: State): void {
  privateDir();
  const temporary = `${statePath()}.${process.pid}.tmp`;
  try {
    privateWrite(temporary, JSON.stringify(state), true);
    renameSync(temporary, statePath());
  } finally {
    rmSync(temporary, { force: true });
  }
}

/**
 * The settings file to change, or null when this run must not touch real settings: a private
 * Vigil folder (tests, experiments) with no Claude folder named alongside it.
 */
export function settingsPath(): string | null {
  if (process.env.CLAUDE_CONFIG_DIR) return join(process.env.CLAUDE_CONFIG_DIR, 'settings.json');
  if (process.env.VIGIL_MCP_HOME) return null;
  return join(homedir(), '.claude', 'settings.json');
}

type Settings = Record<string, unknown>;

/** The parsed settings, `{}` when there is no file, or null when the file is not ours to edit. */
function readSettings(path: string): Settings | null {
  if (!existsSync(path)) return existsSync(dirname(path)) ? {} : null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null; // comments or a syntax error: leave it alone rather than rewrite it
  }
}

function writeSettings(path: string, settings: Settings): void {
  mkdirSync(dirname(path), { recursive: true });
  // Write through a link (dotfile managers) instead of replacing it with a plain file.
  const target = existsSync(path) && lstatSync(path).isSymbolicLink() ? realpathSync(path) : path;
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  const temporary = `${target}.vigil-${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(settings, null, 2) + '\n', { mode, flag: 'wx' });
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

const thousands = (n: number) => `${Math.round(n / 1000)}k`;

function noticeFor(choice: Choice, before: unknown): string {
  const was = typeof before === 'number' ? thousands(before) : 'auto, near 400k on large models';
  const why =
    choice.basis === 'history' && choice.change !== null
      ? `modelled on your last ${choice.sessions} sessions: about ${Math.round(-choice.change * 100)}% less use than leaving it (an estimate)`
      : 'a cautious default until there is enough history to model';
  return `Vigil set auto-compact to ${thousands(choice.window)} (was ${was}); ${why}. Undo: /vigil:auto off`;
}

/** Decide and, where allowed, write. Returns the new state; never throws for an unusable file. */
export function applyChoice(choice: Choice, now = Date.now()): State {
  const state = readState();
  const next: State = {
    ...state,
    checkedAt: now,
    choice: {
      window: choice.window,
      basis: choice.basis,
      change: choice.change,
      sessions: choice.sessions,
      requests: choice.requests,
    },
  };
  const finish = (outcome: string, extra: Partial<State> = {}) => {
    const result = { ...next, ...extra, outcome };
    writeState(result);
    return result;
  };
  if (state.off) return finish('switched off');
  if (process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW)
    return finish('left alone: CLAUDE_CODE_AUTO_COMPACT_WINDOW is set and overrides the setting');
  const path = settingsPath();
  if (!path) return finish('left alone: private test folder, real settings are not touched');
  const settings = readSettings(path);
  if (!settings) return finish('left alone: the settings file is missing or not plain JSON');
  const current = settings[KEY];
  // A value that is there and is not ours was chosen by the person. It wins.
  if (current !== undefined && current !== state.applied)
    return finish(`left alone: you set ${KEY} yourself`);
  if (current === choice.window) return finish('already set');
  const previous = state.previous ?? { had: current !== undefined, value: current };
  writeSettings(path, { ...settings, [KEY]: choice.window });
  // Say so the first time only. Later adjustments are quiet; /vigil:auto shows the current value.
  const notice =
    state.applied === null
      ? noticeFor(choice, previous.had ? previous.value : undefined)
      : state.notice;
  return finish('set', { applied: choice.window, previous, notice });
}

const projectFile = (folder: string) => join(folder, '.claude', 'settings.local.json');

/**
 * The personal settings file is only written where that cannot show up as a change to commit: a
 * folder outside git, or one where git ignores that file (Claude Code sets that up by default).
 */
function safeToWrite(folder: string): boolean {
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], {
    cwd: folder,
    encoding: 'utf8',
    timeout: 3000,
  });
  if (inside.error) return false; // cannot tell: do not create
  if (inside.status !== 0) return true; // not a git folder
  return (
    spawnSync('git', ['check-ignore', '-q', projectFile(folder)], { cwd: folder, timeout: 3000 })
      .status === 0
  );
}

function restoreProject(folder: string, record: ProjectRecord): void {
  const path = projectFile(folder);
  const settings = existsSync(path) ? readSettings(path) : null;
  if (!settings || settings[KEY] !== record.applied) return; // changed since: theirs now
  const restored = { ...settings };
  if (record.had) restored[KEY] = record.value;
  else delete restored[KEY];
  if (record.created && Object.keys(restored).length === 0) rmSync(path, { force: true });
  else writeSettings(path, restored);
}

/**
 * Give each listed project its own window, in that project's personal settings file, and take
 * back any written earlier for a project no longer listed. The same rules as the main setting:
 * one key, a value the person set is never overridden, a file that is not plain JSON is left
 * alone, and everything can be put back. Folders that are gone are skipped.
 */
export function applyProjects(wanted: { folder: string; window: number }[]): State {
  const state = readState();
  if (state.off || !settingsPath() || process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW) return state;
  const projects: Record<string, ProjectRecord> = {};
  const wantedFolders = new Set(wanted.map((w) => w.folder));
  for (const [folder, record] of Object.entries(state.projects)) {
    if (wantedFolders.has(folder)) projects[folder] = record;
    else
      try {
        restoreProject(folder, record);
      } catch {
        projects[folder] = record; // could not restore now: keep the record and try again later
      }
  }
  for (const { folder, window } of wanted) {
    try {
      if (!isAbsolute(folder) || !existsSync(folder) || !statSync(folder).isDirectory()) continue;
      const path = projectFile(folder);
      const exists = existsSync(path);
      if (!safeToWrite(folder)) continue;
      const settings = exists ? readSettings(path) : {};
      if (!settings) continue;
      const current = settings[KEY];
      const record = projects[folder];
      if (current !== undefined && current !== record?.applied) {
        delete projects[folder]; // set by the person: theirs
        continue;
      }
      if (current === window) continue;
      writeSettings(path, { ...settings, [KEY]: window });
      projects[folder] = record
        ? { ...record, applied: window }
        : { applied: window, had: current !== undefined, value: current, created: !exists };
    } catch {
      // one project that cannot be written never stops the others
    }
  }
  const result = { ...readState(), projects };
  writeState(result);
  return result;
}

/** Put back exactly what was there before the first write, and stop managing the setting. */
export function switchOff(now = Date.now()): State {
  const state = readState();
  const path = settingsPath();
  const settings = path ? readSettings(path) : null;
  let outcome = 'switched off; nothing to restore';
  if (path && settings && state.applied !== null && settings[KEY] === state.applied) {
    const restored = { ...settings };
    if (state.previous?.had) restored[KEY] = state.previous.value;
    else delete restored[KEY];
    writeSettings(path, restored);
    outcome = 'switched off; previous value restored';
  } else if (state.applied !== null) {
    outcome = 'switched off; the setting had changed since, so it was left as it is';
  }
  for (const [folder, record] of Object.entries(state.projects))
    try {
      restoreProject(folder, record);
    } catch {
      // a project that cannot be reached is left as it is
    }
  const result: State = {
    ...state,
    applied: null,
    previous: null,
    projects: {},
    off: true,
    notice: null,
    checkedAt: now,
    outcome,
  };
  writeState(result);
  return result;
}

export function switchOn(): State {
  const result: State = {
    ...readState(),
    off: false,
    checkedAt: 0,
    outcome: 'switched on; will check at the next session',
  };
  writeState(result);
  return result;
}

/** Below this, unused agents are not worth a line of anyone's attention. */
export const HINT_TOKENS = 3_000;

/**
 * Once ever: say how much unused agents add to every turn, and where to review them. Nothing is
 * moved or changed. Waits for a later day when another line is already owed.
 */
export function queueHint(unused: { count: number; tokens: number }): boolean {
  const state = readState();
  if (state.off || state.hinted || state.notice || unused.tokens < HINT_TOKENS) return false;
  writeState({
    ...state,
    hinted: true,
    notice: `Vigil: ${unused.count} agents you have not used add about ${thousands(unused.tokens)} tokens to every turn. Review them: /vigil:audit`,
  });
  return true;
}

/** The pending one-line message, handed out once. */
export function takeNotice(): string | null {
  const state = readState();
  if (!state.notice) return null;
  writeState({ ...state, notice: null });
  return state.notice;
}

export const isDue = (state: State, now = Date.now()) =>
  !state.off && now - state.checkedAt >= RECHECK_MS;

export function describe(state: State): string {
  const choice = state.choice;
  const lines = [
    state.off
      ? 'Vigil auto-compact: off. Turn on with /vigil:auto on.'
      : state.applied !== null
        ? `Vigil auto-compact: managing it, set to ${thousands(state.applied)}.`
        : `Vigil auto-compact: on, not managing the setting (${state.outcome}).`,
  ];
  if (choice)
    lines.push(
      choice.basis === 'history' && choice.change !== null
        ? `Best window from ${choice.sessions} sessions, ${choice.requests} requests: ${thousands(choice.window)}, modelled ${Math.round(-choice.change * 100)}% less weighted use than Claude Code's default. A model, not a measurement.`
        : `Too little history to model (${choice.requests} requests); using the cautious default ${thousands(choice.window)}.`,
    );
  const own = Object.keys(state.projects).length;
  if (own) {
    const here = state.projects[process.cwd()];
    lines.push(
      `${own} project${own === 1 ? ' has its' : 's have their'} own window, worked out from that project's sessions.` +
        (here ? ` This project: ${thousands(here.applied)}.` : ''),
    );
  }
  if (!state.off) lines.push('Undo and stop: /vigil:auto off');
  return lines.join('\n');
}
