// Six tiny calls by explicit invocation. No changes to settings; outputs aggregates only.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const arg = (n, d) => {
  const i = process.argv.indexOf('--' + n);
  return i < 0 ? d : process.argv[i + 1];
};
const arms = process.argv.includes('--normal-only') ? ['normal'] : ['bare', 'normal'];
console.log(
  JSON.stringify({ plannedSessions: arms.length * 3, model: 'haiku', maxPromptUsd: 0.25 }),
);
if (!process.argv.includes('--run')) process.exit(0);
const out = resolve(arg('out', `results/baseline-${Date.now()}`));
mkdirSync(out, { mode: 0o700 });
const rows = [];
for (let repeat = 1; repeat <= 3; repeat++)
  for (const arm of repeat % 2 ? arms : [...arms].reverse()) {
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
    ];
    if (arm === 'bare')
      args.push(
        '--setting-sources',
        'project',
        '--strict-mcp-config',
        '--mcp-config',
        '{"mcpServers":{}}',
      );
    const r = spawnSync('claude', args, {
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 16e6,
      env: { ...process.env, VIGIL_MCP_HOME: resolve(out, `${arm}-${repeat}`) },
    });
    const es = (r.stdout || '').split('\n').flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
    const end = es.find((e) => e.type === 'result'),
      init = es.find((e) => e.type === 'system' && e.subtype === 'init');
    const msg = es.find((e) => e.type === 'assistant' && e.message?.usage)?.message;
    const u = msg?.usage;
    rows.push({
      arm,
      repeat,
      success: r.status === 0 && end?.is_error === false,
      turns: end?.num_turns ?? 0,
      usage: end?.usage ?? null,
      firstContext: u
        ? (u.input_tokens ?? 0) +
          (u.cache_creation_input_tokens ?? 0) +
          (u.cache_read_input_tokens ?? 0)
        : null,
      costUsd: end?.total_cost_usd ?? null,
      pluginCount: init?.plugins?.length ?? null,
      mcpCount: init?.mcp_servers?.length ?? null,
    });
    writeFileSync(resolve(out, 'results.json'), JSON.stringify(rows, null, 2), { mode: 0o600 });
    console.log(JSON.stringify(rows.at(-1)));
    if (!rows.at(-1).success) {
      console.error(
        'Run failed; stopping before spending on more sessions. Inspect authentication separately.',
      );
      process.exit(1);
    }
  }
