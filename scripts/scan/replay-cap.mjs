import privacy from './privacy.cjs';
// Read-only: what the cap on large command output would have cut from past sessions. Totals only.
// Usage: node scripts/scan/replay-cap.mjs "$PWD/src"
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import os from 'node:os';
const src = path.resolve(process.argv[2] ?? 'src');
const { planCut, renderCut, preserveFullOutput } = await import(path.join(src, 'cap.ts'));
const { asksAboutOutput } = await import(path.join(src, 'intent.ts'));
const { isRangeRead } = await import(path.join(src, 'cat.ts'));
const { shouldTrim, trim } = await import(path.join(src, 'trim.ts'));
const root = process.env.VIGIL_SCAN_ROOT || path.join(os.homedir(), '.claude', 'projects');
const FAKE = path.join(os.homedir(), '.vigil-mcp', 'outputs', '00000000', 'abcdefgh.txt');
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
  bashChars: 0,
  cutCalls: 0,
  saved: 0,
  exemptRangeCalls: 0,
  exemptRangeChars: 0,
  failedChars: 0,
};
const byWord = {};
const identifiedCuts = new Set();
const matchedCuts = new Set();
const outputKeys = (text) =>
  [...text.matchAll(/\/outputs\/[^\s'"/]+\/[^\s'"\]]+\.txt/g)].map((match) => match[0]);
let matchedReadBackAttempts = 0;
let fullInspections = 0,
  actualCuts = 0,
  actualReadBacks = 0;
const word = (cmd) => {
  const c = cmd
    .trim()
    .split('\n')[0]
    .replace(/^(cd\s+("[^"]*"|\S+)\s*(&&|;)\s*)+/, '')
    .replace(/^(\w+=\S*\s+)+/, '');
  const w = c.split(/\s+/)[0] || '?';
  return /^[\w.\/-]{1,20}$/.test(w) ? path.basename(w) : 'other';
};
for (const f of files) {
  const cmds = new Map();
  const priorCuts = new Set();
  let preserveTurn = false;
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
    if (
      m.type === 'user' &&
      (typeof m.message?.content === 'string' ||
        (Array.isArray(m.message?.content) &&
          m.message.content.some((block) => block.type === 'text') &&
          !m.message.content.some((block) => block.type === 'tool_result')))
    )
      preserveTurn = asksAboutOutput(textOf(m.message.content));
    for (const c of m.message && Array.isArray(m.message.content) ? m.message.content : []) {
      if (c.type === 'tool_use' && ['Read', 'Bash'].includes(c.name)) {
        const request = String(
          c.name === 'Read' ? (c.input?.file_path ?? '') : (c.input?.command ?? ''),
        );
        if (request.includes('/.vigil-mcp/outputs/')) actualReadBacks++;
        const matches = outputKeys(request).filter((key) => priorCuts.has(key));
        if (matches.length) matchedReadBackAttempts++;
        for (const key of matches) matchedCuts.add(key);
      }
      if (c.type === 'tool_use' && c.name === 'Bash')
        cmds.set(c.id, String(c.input?.command ?? ''));
      else if (c.type === 'tool_result') {
        const text = textOf(c.content);
        if (text.includes('[Vigil:') && text.includes('not shown')) {
          actualCuts++;
          for (const key of outputKeys(text)) {
            priorCuts.add(key);
            identifiedCuts.add(key);
          }
        }
        T.allToolChars += text.length;
        const cmd = cmds.get(c.tool_use_id);
        if (cmd === undefined) continue;
        cmds.delete(c.tool_use_id);
        T.bashChars += text.length;
        if (c.is_error) {
          T.failedChars += text.length;
          continue;
        }
        if (preserveTurn || preserveFullOutput(cmd)) {
          fullInspections++;
          continue;
        }
        if (isRangeRead(cmd)) {
          if (text.length > 6000) {
            T.exemptRangeCalls++;
            T.exemptRangeChars += text.length;
          }
          continue;
        }
        if (text.startsWith('<persisted-output>') || m.toolUseResult?.persistedOutputPath) {
          T.persistedCalls = (T.persistedCalls ?? 0) + 1;
          continue;
        } // Claude Code already saved these itself
        const r = m.toolUseResult;
        const parts =
          r && typeof r.stdout === 'string'
            ? [r.stdout, typeof r.stderr === 'string' ? r.stderr : '']
            : [text];
        const noisy = shouldTrim(cmd);
        let raw = 0,
          delivered = 0;
        for (const p of parts) {
          raw += p.length;
          const kept = noisy ? trim(p).text : p;
          const cut = noisy ? null : planCut(kept);
          delivered += cut
            ? renderCut(cut, FAKE).length
            : kept.length + (kept !== p ? `[Vigil: full output saved at ${FAKE}]`.length + 1 : 0);
        }
        if (delivered < raw) {
          T.cutCalls++;
          T.saved += raw - delivered;
          const b = (byWord[word(cmd)] ??= { calls: 0, saved: 0 });
          b.calls++;
          b.saved += raw - delivered;
        }
      }
    }
  }
}
const pc = (n) => ((n / T.allToolChars) * 100).toFixed(1) + '%';
console.log('all tool output chars', T.allToolChars, '| shell output', pc(T.bashChars));
console.log(
  'outputs cut:',
  T.cutCalls,
  '| characters kept out:',
  T.saved,
  '=',
  pc(T.saved),
  'of all tool output, about',
  Math.round(T.saved / 4),
  'tokens',
);
console.log(
  'left alone, line ranges the agent chose (over 6000 chars):',
  T.exemptRangeCalls,
  'calls,',
  pc(T.exemptRangeChars),
);
console.log('left alone, failed commands:', pc(T.failedChars));
console.log(
  'left alone, already saved to a file by Claude Code itself:',
  T.persistedCalls ?? 0,
  'calls',
);
console.log(
  JSON.stringify({
    fullInspections,
    actualCuts,
    actualReadBacks,
    observedReadBacksPerCut: actualCuts ? actualReadBacks / actualCuts : null,
    identifiedCutOutputs: identifiedCuts.size,
    matchedCutOutputs: matchedCuts.size,
    matchedReadBackAttempts,
    matchedOutputReadBackRate: identifiedCuts.size ? matchedCuts.size / identifiedCuts.size : null,
    hypotheticalReadBackRate: null,
  }),
);
