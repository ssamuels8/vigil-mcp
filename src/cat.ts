// Mechanism A through the shell. Agents often read files with `cat` instead of the Read tool.
// This recognises commands that do nothing but print whole files, so the hook can answer them.
// Anything it is not sure about returns null and the command runs untouched.

export interface CatPlan {
  /** Folder from a leading `cd <dir> &&`, if there is one. */
  dir: string | null;
  /** The files the command would print, in order. */
  files: string[];
}

const MAX_FILES = 8;
/** Pipes, redirects, substitution, globs, variables, escapes, background jobs: not a plain read. */
const NOT_PLAIN = /[|<>`\n\\$*?~{}()#!&[\]]/;

function tokens(segment: string): string[] | null {
  const out: string[] = [];
  const token = /\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))(?=\s|$)/y;
  let pos = 0;
  while (pos < segment.length) {
    token.lastIndex = pos;
    const m = token.exec(segment);
    if (!m) return null;
    out.push(m[1] ?? m[2] ?? m[3]);
    pos = token.lastIndex;
  }
  return out;
}

/** `cat a.ts`, `cat a.ts b.ts`, `cd app && cat a.ts; echo ---; cat b.ts`. Everything else: null. */
export function parseCat(command: string): CatPlan | null {
  const c = command.trim().replace(/&&/g, ';');
  if (!c || NOT_PLAIN.test(c) || /^;/.test(c) || /;\s*;/.test(c) || /&&\s*$/.test(command))
    return null;
  const segments = c
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  let dir: string | null = null;
  const files: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const t = tokens(segments[i]);
    if (!t || t.length === 0) return null;
    if (t[0] === 'cd' && i === 0 && t.length === 2 && t[1] !== '' && !t[1].startsWith('-'))
      dir = t[1];
    else if (t[0] === 'echo')
      continue; // a separator between files; dropped, each file gets a header
    else if (
      t[0] === 'cat' &&
      t.length > 1 &&
      t.slice(1).every((a) => a !== '' && !a.startsWith('-'))
    )
      files.push(...t.slice(1));
    else return null;
  }
  return files.length > 0 && files.length <= MAX_FILES ? { dir, files } : null;
}

export interface SedRange {
  file: string;
  from: number;
  to: number;
}

/** Every `sed -n 'A,Bp' file` in a command. Only used to count follow-up reads, so it can be loose. */
export function parseSedRanges(command: string): SedRange[] {
  return command
    .replace(/&&/g, ';')
    .split(/[;\n]/)
    .flatMap((s) => {
      const m = /^sed\s+-n\s+['"]?(\d+),(\d+)p['"]?\s+(?:"([^"]+)"|'([^']+)'|(\S+))$/.exec(
        s.trim(),
      );
      return m ? [{ from: Number(m[1]), to: Number(m[2]), file: m[3] ?? m[4] ?? m[5] }] : [];
    });
}

const SED_RANGE = /^sed\s+-n\s+['"]?\d+,\d+p['"]?\s+(?:"[^"]+"|'[^']+'|\S+)$/;

/** True when a command only prints line ranges the agent chose itself (`sed -n '10,90p' a.ts`). */
export function isRangeRead(command: string): boolean {
  const segments = command
    .replace(/&&/g, ';')
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    segments.some((s) => SED_RANGE.test(s)) &&
    segments.every((s) => SED_RANGE.test(s) || /^echo\b[^|<>`$]*$/.test(s))
  );
}
