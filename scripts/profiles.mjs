// Copies configuration definitions only. Never opens credentials or historical sessions.
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  lstatSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { resolve, join, relative, sep } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { treeDigest } from '../src/plans.ts';
const roots = ['agents', 'skills', 'commands', 'rules', 'plugins', 'CLAUDE.md', 'settings.json'];
const within = (root, p) => {
  const r = relative(root, p);
  return r === '' || (r !== '..' && !r.startsWith('..' + sep) && !r.startsWith(sep));
};
function entries(root) {
  const out = [];
  function walk(p) {
    if (!existsSync(p)) return;
    const s = lstatSync(p);
    if (s.isSymbolicLink())
      throw Error('Profile contains a symlink; prepare an ordinary-file copy yourself.');
    if (s.isDirectory())
      for (const n of readdirSync(p).sort()) {
        if (['.git', 'node_modules'].includes(n)) continue;
        walk(join(p, n));
      }
    else if (s.isFile()) {
      if (/credential|oauth|secret|\.env(?:$|\.)/i.test(relative(root, p)))
        throw Error('Possible credential file in definition tree; no automatic copy.');
      out.push(p);
    } else throw Error('Unsupported profile file');
  }
  for (const n of roots) walk(join(root, n));
  return out;
}
function signature(root) {
  return Object.fromEntries(
    entries(root).map((p) => {
      const b = readFileSync(p);
      let text = b.toString('utf8');
      if (p.endsWith('.json')) text = text.split(root).join('<CONFIG>');
      return [
        relative(root, p),
        createHash('sha256')
          .update(p.endsWith('.json') ? text : b)
          .digest('hex'),
      ];
    }),
  );
}
export function prepareProfiles(source, manifestPath, out) {
  source = resolve(source);
  out = resolve(out);
  if (within(source, out) || within(out, source) || existsSync(out))
    throw Error('Use a new, separate results directory');
  const plan = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const moves = plan.moves;
  if (
    !Array.isArray(moves) ||
    !moves.length ||
    moves.some(
      (m) =>
        m.scope !== 'user' ||
        !['agent', 'skill'].includes(m.kind) ||
        !within(source, m.from) ||
        !['agents', 'skills', 'commands'].includes(relative(source, m.from).split(sep)[0]) ||
        treeDigest(m.from) !== m.digest,
    )
  )
    throw Error('Need an unchanged user-only audit plan with at least one move');
  const settings = existsSync(join(source, 'settings.json'))
    ? JSON.parse(readFileSync(join(source, 'settings.json'), 'utf8'))
    : {};
  if (Object.keys(settings).some((k) => /env|apikey|auth|token|credential/i.test(k)))
    throw Error(
      'Settings include environment or authentication controls; automatic copying is refused.',
    );
  // Inspect the entire allowlist before writing; projects/, history, .claude.json and credentials are excluded.
  const paths = entries(source);
  mkdirSync(out, { mode: 0o700 });
  for (const arm of ['normal', 'lighter']) {
    const dest = join(out, arm);
    mkdirSync(dest, { mode: 0o700 });
    for (const p of paths) {
      const rel = relative(source, p);
      if (arm === 'lighter' && moves.some((m) => within(m.from, p))) continue;
      const target = join(dest, rel);
      mkdirSync(resolve(target, '..'), { recursive: true, mode: 0o700 });
      let data = readFileSync(p);
      if (p.endsWith('.json')) data = Buffer.from(data.toString('utf8').split(source).join(dest));
      writeFileSync(target, data, { mode: 0o600 });
    }
  }
  const metadata = {
    created: new Date().toISOString(),
    removed: moves.map((m) => relative(source, m.from)),
    removedKinds: [
      ...new Map(
        moves.map((move) => [move.kind + ':' + (move.name ?? move.from), move.kind]),
      ).values(),
    ],
    normal: signature(join(out, 'normal')),
    lighter: signature(join(out, 'lighter')),
    limits:
      'No history, memory, account files, credentials or global MCP config copied. Supply the same explicit MCP file to both arms if needed. Validate first-request setup counts against the real baseline; these are controlled config copies, not automatically an exact normal setup.',
  };
  writeFileSync(join(out, 'profiles.json'), JSON.stringify(metadata, null, 2), { mode: 0o600 });
  return metadata;
}
export function validateProfiles(out) {
  const meta = JSON.parse(readFileSync(join(out, 'profiles.json'), 'utf8'));
  for (const arm of ['normal', 'lighter'])
    if (JSON.stringify(signature(join(out, arm))) !== JSON.stringify(meta[arm]))
      throw Error('Profile definitions changed since preparation');
  if (!meta.removed?.length) throw Error('No audit change selected');
  return meta;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n, d) => {
    const i = process.argv.indexOf('--' + n);
    return i < 0 ? d : process.argv[i + 1];
  };
  console.log(
    JSON.stringify({
      plannedSessions: 0,
      action:
        'Prepare two configuration copies without history or credentials; never apply the real plan.',
    }),
  );
  if (process.argv.includes('--run')) {
    process.umask(0o077);
    if (!arg('plan')) throw Error('--plan requires the audit manifest path');
    const r = prepareProfiles(
      arg('source', join(homedir(), '.claude')),
      arg('plan'),
      arg('out', 'results/setup-profiles'),
    );
    console.log(JSON.stringify({ removed: r.removed.length, note: r.limits }));
  }
}
