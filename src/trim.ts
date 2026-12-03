// Mechanism B: cut long command output to the lines that matter.
// Kept: the start, the end (where summaries live), and every error, warning or failure with context.

/** Output at or below this many lines is never touched. */
export const MIN_LINES = 80;
const HEAD = 5;
const TAIL = 20;
const BEFORE = 1;
const AFTER = 3;
/** If trimming would keep more than this share, deliver the original instead. */
const MAX_KEPT_SHARE = 0.6;
/** Past this many matching lines the output is mostly errors; keep the first ones only. */
const MAX_MATCHES = 150;

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const MATTERS = new RegExp(
  [
    '\\berr(or|ors)?\\b',
    '\\bwarn(ing|ings)?\\b',
    '\\bfail(ed|ure|ures|ing)?\\b',
    '\\bfatal\\b',
    '\\bpanic(ked)?\\b',
    '\\bexception\\b',
    'traceback',
    '\\bdenied\\b',
    '\\bnot found\\b',
    '\\bcannot\\b',
    '\\bunable to\\b',
    '\\bdeprecated\\b',
    '\\bvulnerabilit',
    '\\bnot ok\\b',
    '\\bsegmentation fault\\b',
    '\\bkilled\\b',
    '\\btimed? ?out\\b',
    '[✖✗✘×]',
    '^\\s*at .+:\\d+',
    '^E\\s',
    '^npm ERR',
    'TS\\d{4}',
    '^\\s*-->\\s',
  ].join('|'),
  'i',
);
/** Lines that look like matches but are noise: "0 errors", "no warnings", "0 failed". */
const CLEAN = /\b(0|no)\s+(errors?|warnings?|failures?|failed|vulnerabilities)\b/gi;

export interface Trimmed {
  text: string;
  trimmed: boolean;
  totalLines: number;
  keptLines: number;
}

export function trim(raw: string): Trimmed {
  const lines = raw.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const total = lines.length;
  const same: Trimmed = { text: raw, trimmed: false, totalLines: total, keptLines: total };
  if (total <= MIN_LINES) return same;

  const keep = new Uint8Array(total);
  for (let i = 0; i < HEAD; i++) keep[i] = 1;
  for (let i = total - TAIL; i < total; i++) keep[i] = 1;
  let matches = 0;
  for (let i = HEAD; i < total - TAIL && matches < MAX_MATCHES; i++) {
    const plain = lines[i].replace(ANSI, '');
    if (!MATTERS.test(plain.replace(CLEAN, ''))) continue;
    matches++;
    for (let k = Math.max(0, i - BEFORE); k <= Math.min(total - 1, i + AFTER); k++) keep[k] = 1;
  }

  const kept = keep.reduce((n, v) => n + v, 0);
  if (kept > total * MAX_KEPT_SHARE) return same;

  const out: string[] = [];
  let gap = 0;
  for (let i = 0; i < total; i++) {
    if (keep[i]) {
      if (gap) out.push(`… [${gap} line${gap === 1 ? '' : 's'} omitted]`);
      gap = 0;
      out.push(lines[i]);
    } else gap++;
  }
  out.push(
    `[Vigil: ${kept} of ${total} lines shown (start, end, errors, warnings, failures). ` +
      `The exit code is unchanged. To see everything, run the command again with VIGIL_RAW=1 in front of it.]`,
  );
  return { text: out.join('\n') + '\n', trimmed: true, totalLines: total, keptLines: kept };
}

// ---------- which commands get trimmed ----------

const NOISY = [
  /^(npm|pnpm|yarn|bun)\s+(install|i|ci|add|update|test|t|build|run\s+\S+)\b/,
  /^(npx\s+|pnpm\s+exec\s+|yarn\s+|bunx\s+)?(jest|vitest|tsc|eslint|playwright|next\s+build|turbo|webpack|vite\s+build)\b/,
  /^(pytest|python3?\s+-m\s+(pytest|pip|unittest)|pip3?\s+install|uv\s+(sync|pip\s+install|run\s+pytest)|poetry\s+install|tox|mypy|ruff)\b/,
  /^cargo\s+(build|test|check|clippy|install)\b/,
  /^go\s+(build|test|vet|mod)\b/,
  /^(make|mvn|gradle|\.\/gradlew|bundle\s+install|composer\s+install|docker\s+(build|compose\s+build)|brew\s+install|swift\s+(build|test)|xcodebuild|dotnet\s+(build|test))\b/,
];

/**
 * True when the command that produced the output is a known-noisy one (install, build, test).
 * Trimming happens after the command has run, so the command itself is never changed.
 * Commands with pipes, redirects or substitution are left alone: the agent shaped that output itself.
 * For a chain (`cd app && npm test`) the last step decides.
 */
export function shouldTrim(command: string): boolean {
  const c = command.trim();
  if (/[|<>`\n]|\$\(|&\s*$/.test(c.replace(/&&/g, ';'))) return false;
  if (/(^|\s)VIGIL_RAW=/.test(c)) return false;
  const last = c.split(/&&|;/).pop()!.trim();
  const bare = last.replace(/^(\w+=\S*\s+)+/, ''); // drop leading VAR=value
  return NOISY.some((re) => re.test(bare));
}
