// Standalone plan interpreter. Keep preflight and moves together so no mutation precedes validation.
export function planBody(payload: string): string {
  return `const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const moves = JSON.parse(Buffer.from('${payload}', 'base64').toString('utf8'));
const undo = process.env.VIGIL_PLAN_UNDO === '1';
const exists = (p) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
};
const noLinks = (p) => {
  let c = path.resolve(p);
  for (;;) {
    if (exists(c) && fs.lstatSync(c).isSymbolicLink()) throw Error('Symlink found; no move made');
    let up = path.dirname(c);
    if (up === c) break;
    c = up;
  }
};
const digest = (p) => {
  const h = crypto.createHash('sha256');
  const walk = (f) => {
    const s = fs.lstatSync(f);
    if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile())) throw Error('Unsupported file');
    h.update(path.relative(p, f) + '\\0' + (s.mode & 511) + '\\0');
    if (s.isDirectory()) for (const n of fs.readdirSync(f).sort()) walk(path.join(f, n));
    else h.update(fs.readFileSync(f));
  };
  walk(p);
  return h.digest('hex');
};
const selected = moves.map((m) => ({
  ...m,
  source: undo ? m.to : m.from,
  dest: undo ? m.from : m.to,
}));
// Validate the whole plan before making the first move. Re-running resumes a partial plan.
for (const m of selected) {
  noLinks(m.source);
  noLinks(m.dest);
  const a = exists(m.source),
    b = exists(m.dest);
  if (a === b) throw Error('Files changed or destination occupied; no move made');
  if (digest(a ? m.source : m.dest) !== m.digest) throw Error('Contents changed; no move made');
}
let count = 0;
for (const m of selected)
  if (exists(m.source)) {
    fs.mkdirSync(path.dirname(m.dest), { recursive: true, mode: 448 });
    noLinks(m.dest);
    if (exists(m.dest)) throw Error('Destination appeared; stopping');
    fs.renameSync(m.source, m.dest);
    count++;
  }
console.log((undo ? 'Restored ' : 'Moved ') + count + ' items. No files deleted.');
`;
}
