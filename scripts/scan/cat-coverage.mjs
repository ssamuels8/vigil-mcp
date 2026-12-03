import privacy from './privacy.cjs';
// Read-only: how many past `cat` commands the plugin's parser would recognise. Totals only.
// Usage: node scripts/scan/cat-coverage.mjs "$PWD/src/cat.ts"
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import os from 'node:os';
const { parseCat } = await import(process.argv[2]);
const root = process.env.VIGIL_SCAN_ROOT || path.join(os.homedir(), '.claude', 'projects');
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py)$/;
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
const T = {
  allToolChars: 0,
  catCodeBig: { calls: 0, chars: 0 },
  recognised: { calls: 0, chars: 0 },
  missedWhy: {},
};
const why = (cmd) =>
  /\|/.test(cmd)
    ? 'pipe'
    : /<<|>/.test(cmd)
      ? 'redirect'
      : /\n/.test(cmd)
        ? 'several lines'
        : /[$*?~{}()`]/.test(cmd)
          ? 'variables or globs'
          : /\bcat\s+-/.test(cmd)
            ? 'cat options'
            : 'other commands in the chain';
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
      else if (c.type === 'tool_result') {
        const text = textOf(c.content);
        T.allToolChars += text.length;
        const cmd = cmds.get(c.tool_use_id);
        if (cmd === undefined) continue;
        cmds.delete(c.tool_use_id);
        if (c.is_error || text.split('\n').length <= 150) continue;
        const named = [...cmd.matchAll(/\bcat\s+((?:[^\s|;&<>]+\s*)+)/g)].flatMap((x) =>
          x[1].trim().split(/\s+/),
        );
        if (!named.some((n) => CODE.test(n.replace(/["']/g, '')))) continue;
        T.catCodeBig.calls++;
        T.catCodeBig.chars += text.length;
        const plan = parseCat(cmd);
        if (plan && plan.files.some((n) => CODE.test(n))) {
          T.recognised.calls++;
          T.recognised.chars += text.length;
        } else {
          const w = why(cmd);
          const b = (T.missedWhy[w] ??= { calls: 0, chars: 0 });
          b.calls++;
          b.chars += text.length;
        }
      }
    }
  }
}
const pc = (n) => ((n / T.allToolChars) * 100).toFixed(1) + '% of all tool output';
console.log(
  'cat commands naming a code file, output over 150 lines:',
  T.catCodeBig.calls,
  'calls,',
  T.catCodeBig.chars,
  'chars,',
  pc(T.catCodeBig.chars),
);
console.log(
  'recognised by the plugin:',
  T.recognised.calls,
  'calls,',
  T.recognised.chars,
  'chars,',
  pc(T.recognised.chars),
);
for (const [k, v] of Object.entries(T.missedWhy).sort((a, b) => b[1].chars - a[1].chars))
  console.log('  missed,', k + ':', v.calls, 'calls,', v.chars, 'chars,', pc(v.chars));
