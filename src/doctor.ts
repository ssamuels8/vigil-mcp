import {
  closeSync,
  constants,
  fchmodSync,
  openSync,
  readFileSync,
  realpathSync,
  existsSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { privateDir } from './store.ts';
import { config } from './config.ts';
const json = (p: string) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return {};
  }
};
export const nodeSupported = (version: string) => {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 18);
};
export function doctor(
  root = resolve(import.meta.dirname, '..'),
  userHome = homedir(),
  version?: string,
) {
  let claude = version ?? 'unavailable';
  if (version === undefined)
    try {
      claude = execFileSync('claude', ['--version'], {
        encoding: 'utf8',
        timeout: 3000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {}
  const match = claude.match(/\b\d+\.\d+\.\d+\b/),
    v = match?.[0] ?? 'unavailable';
  const hooks = json(join(root, 'hooks', 'hooks.json')).hooks;
  const events = ['PreToolUse', 'PostToolUse', 'SessionStart', 'Stop'];
  const hooksPackaged =
    !!hooks &&
    events.every(
      (e) =>
        Array.isArray(hooks[e]) &&
        hooks[e].some((x: any) =>
          x.hooks?.some(
            (h: any) =>
              h.type === 'command' &&
              h.command === 'node "${CLAUDE_PLUGIN_ROOT}/dist/hook.js" 2>/dev/null || true' &&
              h.timeout > 0,
          ),
        ),
    ) &&
    existsSync(join(root, 'dist', 'hook.js'));
  const installed = json(join(userHome, '.claude', 'plugins', 'installed_plugins.json')).plugins?.[
    'vigil@vigil-mcp'
  ];
  const settings = [
    json(join(userHome, '.claude', 'settings.json')),
    json(join(process.cwd(), '.claude', 'settings.json')),
    json(join(process.cwd(), '.claude', 'settings.local.json')),
  ];
  const enabled =
    Object.assign({}, ...settings.map((s) => s.enabledPlugins ?? {}))['vigil@vigil-mcp'] === true;
  const registered =
    enabled &&
    Array.isArray(installed) &&
    installed.some((x: any) => {
      try {
        return realpathSync(x.installPath) === realpathSync(root);
      } catch {
        return false;
      }
    }) &&
    !settings.some((s) => s.disableAllHooks === true);
  let ledgerWritable = false;
  try {
    const fd = openSync(
      join(privateDir(), 'ledger.jsonl'),
      constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      fchmodSync(fd, 0o600);
      ledgerWritable = true;
    } finally {
      closeSync(fd);
    }
  } catch {}
  let settingsValid = false;
  try {
    config();
    settingsValid = true;
  } catch {}
  return {
    node: process.versions.node,
    nodeSupported: nodeSupported(process.versions.node),
    hooksPackaged,
    hooksRegistration: registered ? 'configured; confirm active events in /hooks' : 'not confirmed',
    ledgerWritable,
    settingsValid,
    claudeVersion: v,
    claudeCompatibility:
      v === '2.1.292'
        ? 'historical non-interactive hook tests'
        : v === '2.1.295'
          ? '18 baseline/ablation requests saved; full interactive hooks unverified'
          : 'untested version',
    platform: process.platform,
    platformCoverage: 'macOS tested locally; Linux CI supplied but not run here; Windows untested',
  };
}
