// The cap: any large command output is delivered as its start and its end. The full text is
// saved to a local file, and a note in the gap says how to read any part of it. Nothing is lost.

/** Output at or below this many characters is never touched. */
export const CAP_TRIGGER = 6000;
const HEAD = 3000;
const TAIL = 1500;

export interface Cut {
  head: string;
  tail: string;
  /** Line numbers of the part left out (1-based, inclusive), or null when the output has very long lines. */
  lines: { from: number; to: number; total: number } | null;
  /** Characters left out. */
  omitted: number;
}

const countLines = (s: string) => s.match(/\n/g)?.length ?? 0;

/** Where to cut, or null when the output is small enough to deliver whole. */
export function planCut(raw: string): Cut | null {
  if (raw.length <= CAP_TRIGGER) return null;
  let headEnd = raw.lastIndexOf('\n', HEAD - 1) + 1;
  let tailStart = raw.indexOf('\n', raw.length - TAIL) + 1;
  // Very long lines (minified files, one-line JSON): cut by characters instead.
  const byLine = headEnd > HEAD / 2 && tailStart > 0 && raw.length - tailStart > TAIL / 2;
  if (!byLine) {
    headEnd = HEAD;
    tailStart = raw.length - TAIL;
  }
  // Do not split UTF-16 surrogate pairs when falling back to character boundaries.
  const splitsPair = (at: number) =>
    /[\uD800-\uDBFF]/.test(raw[at - 1] ?? '') && /[\uDC00-\uDFFF]/.test(raw[at] ?? '');
  if (splitsPair(headEnd)) headEnd--;
  if (splitsPair(tailStart)) tailStart++;
  const head = raw.slice(0, headEnd);
  const tail = raw.slice(tailStart);
  const shown = countLines(head);
  const total = countLines(raw) + (raw.endsWith('\n') ? 0 : 1);
  return {
    head,
    tail,
    lines: byLine
      ? { from: shown + 1, to: total - countLines(tail) - (tail.endsWith('\n') ? 0 : 1), total }
      : null,
    omitted: tailStart - headEnd,
  };
}

/** The delivered text: start, a note where the gap is, end. `path` is where the full output was saved. */
export function renderCut(cut: Cut, path: string): string {
  const quoted = shellQuote(path);
  const note = cut.lines
    ? `[Vigil: lines ${cut.lines.from}-${cut.lines.to} of ${cut.lines.total} are not shown here (${cut.omitted} characters). ` +
      `Nothing was lost. To see part of the full output: sed -n '${cut.lines.from},${Math.min(cut.lines.to, cut.lines.from + 99)}p' ${quoted} ` +
      `(grep -n works on that file too).]`
    : `[Vigil: ${cut.omitted} characters in the middle are not shown here. ` +
      `Nothing was lost. To see part of the full output: tail -c +${Buffer.byteLength(cut.head, 'utf8') + 1} ${quoted} | head -c 4000 ` +
      `(grep -o works on that file too).]`;
  return `${cut.head}${cut.head.endsWith('\n') ? '' : '\n'}${note}\n${cut.tail}`;
}

/** Full-content inspection commands are never shortened, even when the cap is opted in. */
export function preserveFullOutput(command: string): boolean {
  return (
    /\bgit\s+[^;&|\n]*\b(?:diff|show)\b/.test(command) ||
    /(?:^|[;&|\n]\s*|\s)(?:cat|less|more)\s/.test(command)
  );
}

/** Literal POSIX-shell argument, including apostrophes and command-substitution text. */
export const shellQuote = (value: string): string => "'" + value.replace(/'/g, "'\\''") + "'";
