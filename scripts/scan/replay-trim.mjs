import privacy from './privacy.cjs';
// Read-only replay of the existing trimmer over past Bash output. Prints totals only.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import os from 'node:os';
// Usage: node scripts/scan/replay-trim.mjs "$PWD/src/trim.ts"
const { trim, shouldTrim } = await import(process.argv[2]);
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
const T = {
  calls: 0,
  chars: 0,
  failedCalls: 0,
  failedChars: 0,
  eligibleCalls: 0,
  eligibleChars: 0,
  trimmedCalls: 0,
  savedChars: 0,
  anyTrimmedCalls: 0,
  anySavedChars: 0,
  over80Calls: 0,
  over80Chars: 0,
  shapedCalls: 0,
  shapedChars: 0,
  structured: 0,
};
const byWord = {};
const word = (cmd) => {
  let c = cmd.trim().split('\n')[0];
  c = c.replace(/^(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, '').replace(/^(\w+=\S*\s+)+/, '');
  const w = c.split(/\s+/)[0] || '?';
  return privacy.commandCategory(w);
};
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
        const text = textOf(c.content);
        const len = text.length;
        T.calls++;
        T.chars += len;
        const w = word(cmd);
        const b = (byWord[w] ??= { calls: 0, chars: 0, anySaved: 0 });
        b.calls++;
        b.chars += len;
        if (c.is_error) {
          T.failedCalls++;
          T.failedChars += len;
          continue;
        }
        const r = m.toolUseResult;
        const structured = r && typeof r.stdout === 'string';
        if (structured) T.structured++;
        const parts = structured
          ? [r.stdout, typeof r.stderr === 'string' ? r.stderr : '']
          : [text];
        let saved = 0,
          over = false;
        for (const p of parts) {
          const t = trim(p);
          if (t.totalLines > 80) over = true;
          if (t.trimmed) saved += p.length - t.text.length;
        }
        if (over) {
          T.over80Calls++;
          T.over80Chars += len;
        }
        if (saved > 0) {
          T.anyTrimmedCalls++;
          T.anySavedChars += saved;
          b.anySaved += saved;
        }
        if (/[|<>`\n]|\$\(|&\s*$/.test(cmd.trim().replace(/&&/g, ';'))) {
          T.shapedCalls++;
          T.shapedChars += len;
        }
        if (shouldTrim(cmd)) {
          T.eligibleCalls++;
          T.eligibleChars += len;
          if (saved > 0) {
            T.trimmedCalls++;
            T.savedChars += saved;
          }
        }
      }
    }
  }
}
const pc = (n) => ((n / T.chars) * 100).toFixed(1) + '%';
console.log(JSON.stringify(T, null, 1));
console.log(
  'share of Bash output: failed',
  pc(T.failedChars),
  '| eligible (noisy list)',
  pc(T.eligibleChars),
  '| saved as built',
  pc(T.savedChars),
  '| saved if trimmer ran on every successful command',
  pc(T.anySavedChars),
  '| piped/redirected/multi-line commands',
  pc(T.shapedChars),
  '| over 80 lines',
  pc(T.over80Chars),
);
console.log('top commands by output: word calls chars share savedIfTrimmedAnyway');
for (const [w, v] of Object.entries(byWord)
  .sort((a, b) => b[1].chars - a[1].chars)
  .slice(0, 15))
  console.log(w, v.calls, v.chars, pc(v.chars), v.anySaved);
