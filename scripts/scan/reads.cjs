const privacy = require('./privacy.cjs');
// Read-only scan of past Claude Code session logs. Prints totals only, no file contents.
const fs = require('fs'),
  path = require('path'),
  readline = require('readline'),
  os = require('os');
const root = process.env.VIGIL_SCAN_ROOT || path.join(os.homedir(), '.claude', 'projects');
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py)$/i;
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.jsonl')) files.push(p);
  }
})(root);
const T = {
  sessions: 0,
  first: null,
  last: null,
  tools: {},
  readWhole: 0,
  readRanged: 0,
  wholeCode: 0,
  wholeCodeBig: 0,
  wholeCodeBigChars: 0,
  wholeChars: 0,
  rangedChars: 0,
  allResultChars: 0,
  bigNoResult: 0,
  sessionsWithBig: 0,
  byProject: {},
};
const textOf = (c) =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x.text || '').join('') : '';
(async () => {
  for (const f of files) {
    const pending = new Map();
    let any = false,
      big = 0;
    const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
    for await (const line of rl) {
      let m;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      const content = m.message && Array.isArray(m.message.content) ? m.message.content : [];
      if (Number.isFinite(Date.parse(m.timestamp))) {
        const time = new Date(m.timestamp).toISOString();
        if (!T.first || time < T.first) T.first = time;
        if (!T.last || time > T.last) T.last = time;
      }
      for (const c of content) {
        if (c.type === 'tool_use') {
          any = true;
          const name = privacy.toolCategory(c.name);
          T.tools[name] = (T.tools[name] || 0) + 1;
          if (c.name === 'Read' && c.input && typeof c.input.file_path === 'string') {
            const ranged = c.input.offset != null || c.input.limit != null || c.input.pages != null;
            ranged ? T.readRanged++ : T.readWhole++;
            pending.set(c.id, { ranged, code: CODE.test(c.input.file_path) });
          }
        } else if (c.type === 'tool_result') {
          const text = textOf(c.content);
          T.allResultChars += text.length;
          const p = pending.get(c.tool_use_id);
          if (!p) continue;
          pending.delete(c.tool_use_id);
          if (c.is_error) continue;
          if (p.ranged) {
            T.rangedChars += text.length;
            continue;
          }
          T.wholeChars += text.length;
          if (!p.code) continue;
          T.wholeCode++;
          const r = m.toolUseResult && m.toolUseResult.file;
          const lines = r && r.totalLines ? r.totalLines : text.split('\n').length;
          if (lines > 150) {
            T.wholeCodeBig++;
            T.wholeCodeBigChars += text.length;
            big++;
          }
        }
      }
    }
    if (any) {
      T.sessions++;
      if (big) {
        T.sessionsWithBig++;
        const proj = path.relative(root, f).split(path.sep)[0];
        T.byProject[proj] = (T.byProject[proj] || 0) + big;
      }
    }
  }
  const top = Object.entries(T.tools)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);
  const projCount = Object.keys(T.byProject).length;
  delete T.tools;
  delete T.byProject;
  console.log(
    JSON.stringify(
      { logFiles: files.length, ...T, projectsWithBig: projCount, topTools: top },
      null,
      1,
    ),
  );
})();
