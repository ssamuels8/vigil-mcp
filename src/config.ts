import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { home } from './store.ts';
export const DEFAULTS = {
  enabled: true,
  welcome: false,
  meter: true,
  /** Work out and set the best auto-compact window. */
  auto: true,
  /** Tell a compaction what to keep. */
  compactGuide: true,
  statusline: true,
  cold: false,
  outlines: false,
  cap: false,
};
export type Config = typeof DEFAULTS;
/** Invalid configuration is an error, never a request to enable defaults in a hook. */
export function config(): Config {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(home(), 'config.json'), 'utf8'));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') raw = {};
    else throw e;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid settings');
  const c = { ...DEFAULTS };
  for (const k of Object.keys(c) as (keyof Config)[]) {
    if (k in raw) {
      if (typeof raw[k] !== 'boolean') throw new Error('Invalid setting');
      c[k] = raw[k];
    }
  }
  if (process.env.VIGIL_MCP_DISABLED === '1') c.enabled = false;
  return c;
}
