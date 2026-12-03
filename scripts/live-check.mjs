// Prepared experiments only. Default is a plan; --run is Sam's explicit spending command.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { privateDir, privateWrite } from '../src/store.ts';
const kind = process.argv[2];
if (!['listing', 'handoff-permissions'].includes(kind))
  throw Error('Choose listing or handoff-permissions');
const sessions = kind === 'listing' ? 1 : 2;
console.log(
  JSON.stringify({
    experiment: kind,
    sessions,
    maxBudgetUsdPerPrompt: 0.25,
    mode: process.argv.includes('--run') ? 'run' : 'dry-run',
  }),
);
if (!process.argv.includes('--run')) process.exit(0);
const out = resolve('results', `${kind}-${Date.now()}`),
  cwd = join(out, 'project');
mkdirSync(cwd, { recursive: true, mode: 0o700 });
const marker = 'vigil-listing-fixture-' + randomUUID().slice(0, 8),
  rows = [];
if (kind === 'listing')
  for (const [folder, name] of [
    ['agents', marker],
    ['agents.vigil-disabled-check', marker + '-hidden'],
  ]) {
    const d = join(cwd, '.claude', folder);
    mkdirSync(d, { recursive: true, mode: 0o700 });
    writeFileSync(
      join(d, 'fixture.md'),
      `---\nname: ${name}\ndescription: Test-only listing fixture.\n---\nReply READY.\n`,
      { mode: 0o600 },
    );
  }
let note;
if (kind === 'handoff-permissions') {
  note = join(privateDir('handoffs'), `permission-check-${randomUUID()}.md`);
  privateWrite(note, 'The verification word is VIGIL_NOTE_READ_OK.', true);
}
for (const arm of kind === 'listing' ? ['listing'] : ['file', 'paste']) {
  const prompt =
    kind === 'listing'
      ? 'Reply READY only. Do not use tools.'
      : arm === 'file'
        ? `Read ${JSON.stringify(note)} and reply with the verification word only.`
        : 'The verification word is VIGIL_NOTE_READ_OK. Reply with that word only.';
  const args = [
    '-p',
    prompt,
    '--model',
    'haiku',
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--mcp-config',
    '{"mcpServers":{}}',
    '--max-budget-usd',
    '.25',
    '--permission-mode',
    'default',
  ];
  if (kind === 'handoff-permissions') args.push('--tools', 'Read');
  const r = spawnSync('claude', args, {
    cwd,
    encoding: 'utf8',
    timeout: 90000,
    maxBuffer: 16e6,
    env: { ...process.env, VIGIL_MCP_HOME: join(out, 'vigil') },
  });
  const es = (r.stdout || '').split('\n').flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    }),
    end = es.find((e) => e.type === 'result'),
    init = es.find((e) => e.type === 'system' && e.subtype === 'init');
  const agents = (init?.agents ?? []).map((x) => (typeof x === 'string' ? x : x.name));
  const success = r.status === 0 && end?.is_error === false;
  rows.push({
    arm,
    success,
    costUsd: end?.total_cost_usd ?? null,
    usage: end?.usage ?? null,
    activeListed: kind === 'listing' ? agents.includes(marker) : null,
    archivedListed: kind === 'listing' ? agents.includes(marker + '-hidden') : null,
    noteRead:
      kind === 'handoff-permissions'
        ? String(end?.result ?? '').includes('VIGIL_NOTE_READ_OK')
        : null,
    permissionDenials: end?.permission_denials?.length ?? null,
  });
  writeFileSync(join(out, 'results.json'), JSON.stringify({ kind, rows }, null, 2), {
    mode: 0o600,
  });
  console.log(JSON.stringify(rows.at(-1)));
  if (!success) {
    console.error('Run failed; results saved. No authentication changes attempted.');
    process.exit(1);
  }
}
console.log(`Results: ${out}/results.json`);
