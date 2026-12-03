// Everything Vigil keeps lives in one local folder. Nothing leaves the machine.
import {
  constants,
  closeSync,
  chmodSync,
  fchmodSync,
  lstatSync,
  openSync,
  writeSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { join, resolve, relative } from 'node:path';
import type { Item } from './outline/types.ts';

export const home = () => resolve(process.env.VIGIL_MCP_HOME || join(homedir(), '.vigil-mcp'));
const key = (s: string) => createHash('sha256').update(s).digest('hex');

function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function privateDir(name = '.'): string {
  const root = home(),
    d = resolve(root, name);
  if (relative(root, d).startsWith('..')) throw new Error('Outside storage');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const parts = relative(root, d).split(/[\\/]/).filter(Boolean);
  let p = root;
  for (const part of ['', ...parts]) {
    if (part) p = join(p, part);
    try {
      mkdirSync(p, { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    if (lstatSync(p).isSymbolicLink() || !lstatSync(p).isDirectory())
      throw new Error('Unsafe storage');
    chmodSync(p, 0o700);
  }
  return d;
}
export function privateWrite(path: string, text: string, exclusive = false): void {
  const fd = openSync(
    path,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_NOFOLLOW |
      (exclusive ? constants.O_EXCL : constants.O_TRUNC),
    0o600,
  );
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, text);
  } finally {
    closeSync(fd);
  }
}
export function once(label: string): boolean {
  try {
    privateWrite(join(privateDir('once'), key(label)), '', true);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}
function writeJson(path: string, value: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    privateWrite(tmp, JSON.stringify(value), true);
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}
const dir = privateDir;

// --- outline cache: one entry per file version (git blob), built once ---

export function cachedOutline(blob: string, version: number): Item[] | null {
  return readJson<Item[] | null>(join(home(), 'cache', `${blob}.v${version}.json`), null);
}

export function cacheOutline(blob: string, version: number, items: Item[]): void {
  writeJson(join(dir('cache'), `${blob}.v${version}.json`), items);
}

// --- per-session state ---

export interface Session {
  /** Files edited in this session: always delivered in full. */
  edited: string[];
  /** Files delivered as an outline in this session, by path. */
  outlined: Record<string, string>;
}

const sessionPath = (id: string) => join(dir('sessions'), `${id.replace(/[^\w.-]/g, '_')}.json`);

export function readSession(id: string): Session {
  return readJson<Session>(sessionPath(id), { edited: [], outlined: {} });
}

export function writeSession(id: string, s: Session): void {
  writeJson(sessionPath(id), s);
}

// --- full copies of capped command output ---

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const outputsDir = () => join(home(), 'outputs');
let saved = 0;

/** Saves the full output of a capped command and returns the path. Only this user can read it. */
export function saveOutput(session: string, text: string): string {
  // Short names: the path is repeated in the note the agent reads, so every character costs.
  const d = privateDir(join('outputs', key(session).slice(0, 16)));
  const path = join(d, `${Date.now().toString(36)}${saved++ || ''}.txt`);
  privateWrite(path, text, true);
  if (Math.random() < 0.05) pruneOutputs();
  return path;
}

/** Saved outputs are kept for a week. */
function pruneOutputs(): void {
  try {
    for (const name of readdirSync(outputsDir())) {
      const d = join(outputsDir(), name);
      if (Date.now() - statSync(d).mtimeMs > WEEK_MS) rmSync(d, { recursive: true, force: true });
    }
  } catch {
    /* cleaning up is best effort */
  }
}

// --- ledger behind the one number ---

export type Entry =
  | { t: string; session: string; kind: 'outline'; file: string; full: number; delivered: number }
  | { t: string; session: string; kind: 'range'; file: string; chars: number }
  | { t: string; session: string; kind: 'trim'; raw: number; delivered: number }
  | { t: string; session: string; kind: 'refetch'; chars: number };

export function record(entry: Entry): void {
  const fd = openSync(
    join(dir('.'), 'ledger.jsonl'),
    constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    fchmodSync(fd, 0o600);
    writeSync(fd, JSON.stringify(entry) + '\n');
  } finally {
    closeSync(fd);
  }
}

export function readLedger(): Entry[] {
  let raw = '';
  try {
    raw = readFileSync(join(home(), 'ledger.jsonl'), 'utf8');
  } catch {
    return [];
  }
  return raw.split('\n').flatMap((l) => {
    try {
      return l ? [JSON.parse(l) as Entry] : [];
    } catch {
      return [];
    }
  });
}
