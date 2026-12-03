import privacy from './privacy.cjs';
// Read-only: what past `cat` and `sed` shell commands were reading. Totals only.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import os from 'node:os';
const root = process.env.VIGIL_SCAN_ROOT || path.join(os.homedir(), '.claude', 'projects');
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.jsonl')) files.push(p);
  }
})(root);
const textOf = (c) =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text || '').join('') : '';
const GROUPS = [
  ['code', /\.(ts|tsx|js|jsx|mjs|cjs|py)$/i],
  ['data', /\.(json|jsonl|ya?ml|toml|csv|lock|env)$/i],
  ['docs', /\.(md|mdx|txt)$/i],
  ['web', /\.(html?|css|scss|svg)$/i],
  ['logs', /\.(log|out|err)$/i],
  ['othercode', /\.(sh|go|rs|java|rb|swift|sql|c|h|cpp|php|kt)$/i],
];
const group = (f) => {
  for (const [g, re] of GROUPS) if (re.test(f)) return g;
  return 'unknown';
};
const lead = (cmd) =>
  cmd
    .trim()
    .split('\n')[0]
    .replace(/^(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, '')
    .replace(/^(\w+=\S*\s+)+/, '');
const stats = {};
const add = (k, len, lines) => {
  const s = (stats[k] ??= { calls: 0, chars: 0, big: 0, bigChars: 0 });
  s.calls++;
  s.chars += len;
  if (lines > 150) {
    s.big++;
    s.bigChars += len;
  }
};
const sedRanges = [];
let total = 0;
for (const f of files) {
  const cmds = new Map();
  for await (const line of readline.createInterface({
    input: fs.createReadStream(f),
    crlfDelay: Infinity,
  })) {
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    for (const c of m.message && Array.isArray(m.message.content) ? m.message.content : []) {
      if (c.type === 'tool_use' && c.name === 'Bash')
        cmds.set(c.id, String(c.input?.command ?? ''));
      else if (c.type === 'tool_result' && cmds.has(c.tool_use_id)) {
        const cmd = cmds.get(c.tool_use_id);
        cmds.delete(c.tool_use_id);
        const text = textOf(c.content),
          len = text.length,
          lines = text.split('\n').length;
        total += len;
        const l = lead(cmd),
          w = l.split(/\s+/)[0];
        if (w !== 'cat' && w !== 'sed') continue;
        const first = l.split(/&&|;|\|/)[0];
        const multi = /&&|;|\n/.test(cmd.trim()) ? '+more' : '';
        if (w === 'cat') {
          if (/<<|^cat\s*>/.test(first) || /^cat\s+[^|;&]*>\s*\S/.test(first)) {
            add('cat: writes a file', len, lines);
            continue;
          }
          const args = first
            .split(/\s+/)
            .slice(1)
            .filter((a) => !a.startsWith('-'))
            .map((a) => a.replace(/^["']|["']$/g, ''));
          if (!args.length) {
            add('cat: no file named', len, lines);
            continue;
          }
          const piped = /^[^;&\n]*\|/.test(l) ? ' piped' : '';
          add(
            `cat ${group(args[0])}${args.length > 1 ? ' (several files)' : ''}${piped}${multi}`,
            len,
            lines,
          );
          add(`CAT TOTAL ${group(args[0])}`, len, lines);
        } else {
          const r = /(\d+),(\d+)p/.exec(first);
          if (/\s-n\b/.test(first) && r) {
            const tok =
              first
                .split(/\s+/)
                .filter((a) => /\.\w+["']?$/.test(a))
                .pop() || '';
            const g = group(tok.replace(/["']/g, ''));
            add(`SED RANGE ${g}`, len, lines);
            sedRanges.push(+r[2] - +r[1] + 1);
          } else add('sed: other use', len, lines);
        }
      }
    }
  }
}
const pc = (n) => ((n / total) * 100).toFixed(1) + '%';
console.log('all tool-Bash output chars', total);
console.log('label | calls | chars | share of Bash output | calls over 150 lines | their chars');
for (const [k, v] of Object.entries(stats)
  .sort((a, b) => b[1].chars - a[1].chars)
  .slice(0, 34))
  console.log([k, v.calls, v.chars, pc(v.chars), v.big, v.bigChars].join(' | '));
sedRanges.sort((a, b) => a - b);
console.log(
  'sed ranges:',
  sedRanges.length,
  'median lines',
  sedRanges[sedRanges.length >> 1],
  'p90',
  sedRanges[Math.floor(sedRanges.length * 0.9)],
);
