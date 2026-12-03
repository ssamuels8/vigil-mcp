// A field-delivery check, not an interactive rendering claim. No credentials are inspected.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
console.log(
  JSON.stringify({
    plannedSessions: 2,
    maxPromptUsd: 0.25,
    purpose:
      'Compare print-mode context with/without a terminal-only hook notification; interactive rendering remains manual',
  }),
);
if (!process.argv.includes('--run')) process.exit(0);
process.umask(0o077);
const out = resolve(`results/notice-${Date.now()}`);
mkdirSync(out, { mode: 0o700 });
const rows = [];
for (const arm of ['plain', 'notice']) {
  const project = join(out, arm);
  mkdirSync(join(project, '.claude'), { recursive: true, mode: 0o700 });
  const hook = join(project, 'notice.cjs');
  writeFileSync(
    hook,
    `process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({terminalSequence:'\\u001b]9;VIGIL_DISPLAY_PROBE: 250k; try /compact.\\u0007'})));`,
    { mode: 0o600 },
  );
  writeFileSync(
    join(project, '.claude', 'settings.json'),
    JSON.stringify(
      arm === 'plain'
        ? {}
        : {
            hooks: {
              UserPromptSubmit: [
                { hooks: [{ type: 'command', command: `node "${hook}"`, timeout: 3 }] },
              ],
            },
          },
    ),
    { mode: 0o600 },
  );
  const result = spawnSync(
    'claude',
    [
      '-p',
      'Reply READY only. Do not use tools.',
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
    ],
    { cwd: project, encoding: 'utf8', timeout: 90000, maxBuffer: 16e6 },
  );
  const events = (result.stdout || '').split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  const end = events.find((event) => event.type === 'result'),
    usage = events.find((event) => event.type === 'assistant' && event.message?.usage)?.message
      .usage;
  rows.push({
    arm,
    success: result.status === 0 && end?.is_error === false,
    firstContext: usage
      ? usage.input_tokens +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0)
      : null,
    costUsd: end?.total_cost_usd ?? null,
    unexpectedEcho: String(end?.result ?? '').includes('VIGIL_DISPLAY_PROBE'),
  });
  writeFileSync(
    join(out, 'results.json'),
    JSON.stringify(
      {
        rows,
        label:
          'Print-mode smoke test only; equal input sizes do not prove all hosts ignore the field',
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log(JSON.stringify(rows.at(-1)));
  if (!rows.at(-1).success) {
    process.exitCode = 1;
    break;
  }
}
