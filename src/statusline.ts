import { coldState } from './cold.ts';
import { config } from './config.ts';
import { freshBaseline } from './baseline-result.ts';
// Display only. No model context, ledger scans, disk writes, or network.
import { readFileSync } from 'node:fs';
import { usageOf } from './usage.ts';
try {
  if (process.env.VIGIL_MCP_DISABLED === '1') process.exit(0);
  const settings = config();
  if (!settings.enabled || !settings.statusline) process.exit(0);
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const u = usageOf(input.context_window?.current_usage);
  const base = freshBaseline();
  const cold = typeof input.transcript_path === 'string' ? coldState(input.transcript_path) : null;
  const idle = cold
    ? ` · idle ${cold.idleMinutes}m${cold.possibleCold ? ' · cache cold?' : cold.thresholdKnown ? '' : ' · cache unknown'}`
    : '';
  process.stdout.write(
    u
      ? `Vigil context ${(u.context / 1000).toFixed(1)}k · cached ${(u.cacheRead / 1000).toFixed(1)}k${base ? ` · ${(u.context / base).toFixed(1)}× fresh` : ''}${idle}${u.context >= 200000 ? ' · /compact or /vigil:handoff' : ''}`
      : 'Vigil context unknown',
  );
} catch {
  // Corrupt input or configuration cannot affect a session.
}
