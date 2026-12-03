import { readFileSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { home, once, privateDir, privateWrite } from './store.ts';
import { latestSnapshot } from './tail.ts';
import type { Config } from './config.ts';
import type { analyzeLevers } from './levers.ts';

export function saveAnalysis(analysis: ReturnType<typeof analyzeLevers>) {
  privateWrite(
    join(privateDir(), 'analysis.json'),
    JSON.stringify({
      recordedAt: new Date().toISOString(),
      thresholdMs: analysis.gaps.thresholdMs,
      contextMinimum: 50000,
      coverage: analysis.coverage,
      cold: analysis.cold,
    }),
  );
}
export function coldThreshold(): number | null {
  try {
    const record = JSON.parse(readFileSync(join(home(), 'analysis.json'), 'utf8'));
    if (
      Date.parse(record.recordedAt) > Date.now() ||
      Date.now() - Date.parse(record.recordedAt) > 30 * 864e5 ||
      !Number.isFinite(Date.parse(record.recordedAt))
    )
      return null;
    return Number.isFinite(record.thresholdMs) && record.thresholdMs >= 60000
      ? record.thresholdMs
      : null;
  } catch {
    return null;
  }
}
export function coldState(path: string, now = Date.now()) {
  const snapshot = latestSnapshot(path),
    threshold = coldThreshold();
  if (!snapshot?.time || snapshot.time > now) return null;
  const idleMs = now - snapshot.time;
  return {
    context: snapshot.usage.context,
    idleMinutes: Math.floor(idleMs / 60000),
    possibleCold: threshold !== null && idleMs >= threshold && snapshot.usage.context >= 50000,
    thresholdKnown: threshold !== null,
  };
}
const pendingPath = (session: string) =>
  join(home(), 'notices', createHash('sha256').update(session).digest('hex'));
export function consumeBeforeTurnNotice(session: string): boolean {
  const path = pendingPath(session);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}
export function coldMessage(input: any, settings: Config): string | null {
  if (
    !settings.enabled ||
    !settings.cold ||
    input.agent_id ||
    input.agent_type ||
    input.hook_event_name !== 'UserPromptSubmit'
  )
    return null;
  if (typeof input.session_id !== 'string' || typeof input.transcript_path !== 'string')
    return null;
  if (typeof input.prompt === 'string' && /^\s*\/(compact|vigil:handoff)\b/.test(input.prompt))
    return null;
  const state = coldState(input.transcript_path);
  if (!state?.possibleCold || !once(`cold-notice:${input.session_id}`)) return null;
  privateDir('notices');
  privateWrite(pendingPath(input.session_id), '1', true);
  return `Vigil: ${Math.round(state.context / 1000)}k idle ${state.idleMinutes}m; if cold, cache input costs up to 12.5x a read. Try /compact or /vigil:handoff first; turn proceeds.`;
}
