// One tiny call per arm: the normal setup with one thing switched off, through command-line
// flags only. No settings are changed. Prints the first-request context size per arm.
//   node scripts/ablate.mjs plugin-a@market plugin-b@market …
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const plugins = process.argv.slice(2).filter((a) => !a.startsWith('--'));
console.log(
  JSON.stringify({ plannedSessions: plugins.length + 4, model: 'haiku', maxPromptUsd: 0.25 }),
);
if (!process.argv.includes('--run')) process.exit(0);
const out = resolve(`results/ablate-${Date.now()}`);
mkdirSync(out, { recursive: true, mode: 0o700 });
const NO_MCP = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];
const off = (names) => [
  '--settings',
  JSON.stringify({ enabledPlugins: Object.fromEntries(names.map((n) => [n, false])) }),
];
const arms = [
  ['normal', []],
  ...plugins.map((p) => [`without ${p}`, off([p])]),
  ['without MCP servers', NO_MCP],
  ['without selected plugins and MCP servers', [...off(plugins), ...NO_MCP]],
  ['bare (project settings only)', ['--setting-sources', 'project', ...NO_MCP]],
];
const rows = [];
for (const [arm, extra] of arms) {
  const args = [
    '-p',
    'Reply READY only. Do not use tools.',
    '--model',
    'haiku',
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--max-budget-usd',
    '0.25',
    ...extra,
  ];
  const r = spawnSync('claude', args, {
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16e6,
    env: { ...process.env, VIGIL_MCP_HOME: resolve(out, 'home') },
  });
  const es = (r.stdout || '').split('\n').flatMap((l) => {
    try {
      return [JSON.parse(l)];
    } catch {
      return [];
    }
  });
  const init = es.find((e) => e.type === 'system' && e.subtype === 'init');
  const u = es.find((e) => e.type === 'assistant' && e.message?.usage)?.message.usage;
  const context = u
    ? (u.input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0)
    : null;
  rows.push({
    arm,
    context,
    plugins: init?.plugins?.length ?? null,
    mcp: init?.mcp_servers?.length ?? null,
    tools: init?.tools?.length ?? null,
    skills: init?.skills?.length ?? null,
    agents: init?.agents?.length ?? null,
  });
  writeFileSync(resolve(out, 'results.json'), JSON.stringify(rows, null, 2), { mode: 0o600 });
  if (context == null) {
    console.error(`${arm}: no result, stopping.`);
    process.exit(1);
  }
  const delta = rows[0].context - context;
  console.log(
    `${String(context).padStart(7)}  ${arm === 'normal' ? '' : `(${delta >= 0 ? '-' : '+'}${Math.abs(delta)}) `}${arm}  [plugins ${rows.at(-1).plugins}, mcp ${rows.at(-1).mcp}, tools ${rows.at(-1).tools}, skills ${rows.at(-1).skills}, agents ${rows.at(-1).agents}]`,
  );
}
