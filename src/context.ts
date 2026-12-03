import { consumeBeforeTurnNotice } from './cold.ts';
import { freshBaseline } from './baseline-result.ts';
import { latestSnapshot } from './tail.ts';
import { once } from './store.ts';
import { readState } from './autocompact.ts';
import type { Config } from './config.ts';
export const latestUsage = (path: string) => latestSnapshot(path)?.usage ?? null;

// Terminal-only notifications are ignored in print/SDK mode; they never block or inject text.
export function displayMessage(message: string) {
  return { terminalSequence: `\u001b]9;${message.replace(/[\x00-\x1f\x7f]/g, ' ')}\u0007` };
}
// Highest first. 100k is where the live comparison branched (see README); 200k and 400k
// are where most measured use sits.
const THRESHOLDS = [400000, 200000, 100000];
export function contextMessage(input: any, c: Config): string | null {
  if (!c.enabled || input.agent_id || input.agent_type || input.isSidechain) return null;
  if (input.hook_event_name === 'SessionStart' && c.welcome && once('welcome-v2'))
    return 'Vigil: 0 automatic changes; inspect context with /vigil:audit. Disable: claude plugin disable vigil@vigil-mcp';
  if (
    input.hook_event_name !== 'Stop' ||
    !c.meter ||
    input.stop_hook_active ||
    typeof input.session_id !== 'string' ||
    typeof input.transcript_path !== 'string'
  )
    return null;
  const snapshot = latestSnapshot(input.transcript_path);
  // Without a request ID, suppress subsequent notices for the session rather than guess a turn.
  const turnKey = input.prompt_id ?? snapshot?.request ?? 'unidentified-request';
  if (consumeBeforeTurnNotice(input.session_id)) {
    once(`notice-turn:${input.session_id}:${turnKey}`);
    return null;
  }
  const u = snapshot?.usage;
  if (!u) return null;
  // With the window managed, compaction happens by itself; a line asking for it would be noise.
  if (c.auto && readState().applied !== null) return null;
  const threshold = THRESHOLDS.find((n) => u.context >= n);
  if (!threshold) return null;
  // Mark lower thresholds too: compaction must not make an older warning reappear.
  if (!once(`notice-turn:${input.session_id}:${turnKey}`)) return null;
  const fresh = once(`meter:${input.session_id}:${threshold}`);
  for (const lower of THRESHOLDS.filter((n) => n < threshold))
    once(`meter:${input.session_id}:${lower}`);
  if (!fresh) return null;
  const base = freshBaseline();
  return `Vigil: last input ${Math.round(u.context / 1000)}k${base ? `, about ${(u.context / base).toFixed(1)} times your measured fresh request` : ''}. At a good stopping point, /compact: in tests from about 100k the rest of the work cost 21 to 73% less and still passed.`;
}
