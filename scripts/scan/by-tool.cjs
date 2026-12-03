const privacy = require('./privacy.cjs');
// Read-only: characters of tool output per tool across past sessions. Totals only.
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
const chars = {},
  big = { n: 0, chars: 0 };
(async () => {
  for (const f of files) {
    const names = new Map();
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
        if (c.type === 'tool_use') names.set(c.id, privacy.toolCategory(c.name));
        else if (c.type === 'tool_result') {
          const n = names.get(c.tool_use_id) || 'unknown',
            len = textOf(c.content).length;
          chars[n] = (chars[n] || 0) + len;
          if (n === 'Bash' && len > 4000) {
            big.n++;
            big.chars += len;
          }
        }
      }
    }
  }
  const total = Object.values(chars).reduce((a, b) => a + b, 0);
  console.log('total', total);
  for (const [n, v] of Object.entries(chars)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8))
    console.log(n, v, ((v / total) * 100).toFixed(1) + '%');
  console.log(
    'Bash results over 4000 chars:',
    big.n,
    big.chars,
    ((big.chars / total) * 100).toFixed(1) + '%',
  );
})();
