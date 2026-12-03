const privacy = require('./privacy.cjs');
// Read-only: total tokens by type across past sessions, to compare with the size of tool output.
const fs = require('fs'),
  path = require('path'),
  readline = require('readline'),
  os = require('os');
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
const T = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, turns: 0, toolChars: 0 };
(async () => {
  for (const f of files) {
    const seen = new Set();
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
      const msg = m.message;
      if (!msg) continue;
      if (msg.usage && msg.id && !seen.has(msg.id)) {
        seen.add(msg.id);
        T.turns++;
        T.input += msg.usage.input_tokens || 0;
        T.cacheWrite += msg.usage.cache_creation_input_tokens || 0;
        T.cacheRead += msg.usage.cache_read_input_tokens || 0;
        T.output += msg.usage.output_tokens || 0;
      }
      for (const c of Array.isArray(msg.content) ? msg.content : [])
        if (c.type === 'tool_result') T.toolChars += textOf(c.content).length;
    }
  }
  const toolTokens = Math.round(T.toolChars / 4);
  const all = T.input + T.cacheWrite + T.cacheRead + T.output;
  // Rough price weights relative to plain input: cache write 1.25, cache read 0.1, output 5.
  const weighted = T.input + T.cacheWrite * 1.25 + T.cacheRead * 0.1 + T.output * 5;
  console.log(JSON.stringify({ ...T, toolTokens, allTokens: all }, null, 1));
  console.log(
    'model turns:',
    T.turns,
    '| average context re-read per turn:',
    Math.round(T.cacheRead / T.turns),
    'tokens',
  );
  console.log(
    'tool output as a share of fresh input (input + cache write):',
    ((toolTokens / (T.input + T.cacheWrite)) * 100).toFixed(1) + '%',
  );
  console.log(
    'price-weighted shares: cache read',
    (((T.cacheRead * 0.1) / weighted) * 100).toFixed(1) + '%',
    '| cache write',
    (((T.cacheWrite * 1.25) / weighted) * 100).toFixed(1) + '%',
    '| output',
    (((T.output * 5) / weighted) * 100).toFixed(1) + '%',
    '| plain input',
    ((T.input / weighted) * 100).toFixed(1) + '%',
  );
  console.log(
    'tool output, written once at cache-write price, as a share of weighted total:',
    (((toolTokens * 1.25) / weighted) * 100).toFixed(1) + '%',
  );
})();
