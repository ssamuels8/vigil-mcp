import { readFileSync, readdirSync, lstatSync, realpathSync, existsSync } from 'node:fs';
import { join, resolve, relative, basename, dirname, sep } from 'node:path';
export const AGENT_OVERHEAD = 0; // Calibrated against the supplied 21,450 residual; see SPEC section 20.
export type Item = {
  kind: 'agent' | 'skill' | 'plugin' | 'MCP' | 'instructions' | 'memory';
  scope: 'user' | 'project' | 'plugin';
  name: string;
  estimatedTokens: number | null;
  path?: string;
  movePath?: string;
  root?: string;
  aliases: string[];
  valid: boolean;
  settingScope?: 'user' | 'project' | 'local';
  alternates?: { path: string; valid: boolean; estimatedTokens: number | null }[];
  note?: string;
};
export const readJson = (definitionPath: string) => {
  try {
    return JSON.parse(readFileSync(definitionPath, 'utf8'));
  } catch {
    return {};
  }
};
export const within = (root: string, path: string) => {
  const r = relative(resolve(root), resolve(path));
  return r === '' || (!r.startsWith(`..${sep}`) && r !== '..' && !r.startsWith(sep));
};
/** Conservative frontmatter subset. Unsupported YAML is never eligible for a move. */
export function metadata(text: string): Record<string, string> | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const out: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const metadataFields = /^([\w-]+):\s*(.*)$/.exec(lines[i]);
    if (!metadataFields) continue;
    if (!['name', 'description', 'disable-model-invocation', 'paths'].includes(metadataFields[1]))
      continue;
    let value = metadataFields[2];
    if (/^[>|][-+]?$/.test(value)) {
      const parts: string[] = [];
      while (i + 1 < lines.length && (/^\s/.test(lines[i + 1]) || !lines[i + 1]))
        parts.push(lines[++i].trim());
      value = parts.join(' ');
    } else if (value.startsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        return null;
      }
    } else if (value.startsWith("'")) {
      if (!value.endsWith("'")) return null;
      value = value.slice(1, -1).replace(/''/g, "'");
    } else if (/^[&*!{[]/.test(value)) return null;
    if (typeof value !== 'string') return null;
    out[metadataFields[1]] = value.trim();
  }
  return out;
}
function files(root: string): string[] {
  try {
    if (lstatSync(root).isSymbolicLink()) return [];
    return readdirSync(root, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? files(join(root, e.name)) : e.isFile() ? [join(root, e.name)] : [],
    );
  } catch {
    return [];
  }
}
export function definitions(
  root: string,
  kind: 'agent' | 'skill',
  scope: Item['scope'],
  plugin?: string,
): Item[] {
  const found = files(root)
    .filter((definitionPath) =>
      kind === 'agent'
        ? definitionPath.endsWith('.md')
        : basename(definitionPath) === 'SKILL.md' ||
          (basename(root) === 'commands' && definitionPath.endsWith('.md')),
    )
    .flatMap((definitionPath) => {
      try {
        if (lstatSync(definitionPath).size > 2e6) return [];
        const metadataFields = metadata(readFileSync(definitionPath, 'utf8')),
          fallback =
            kind === 'agent' || basename(root) === 'commands'
              ? basename(definitionPath, '.md')
              : basename(dirname(definitionPath));
        const local = metadataFields?.name || fallback;
        // Agent names are display text and often contain spaces ("AI Engineer"); only control characters are refused.
        if (!local || local.length > 200 || /[\u0000-\u001f]/.test(local)) return [];
        const name = plugin
          ? `${plugin}:${kind === 'agent' ? relative(root, definitionPath).replace(/\.md$/, '').split(sep).join(':') : local}`
          : local;
        const valid =
          !!metadataFields &&
          !!metadataFields.description &&
          (kind !== 'agent' || !!metadataFields.name);
        const estimatedTokens = !valid
          ? null
          : metadataFields['disable-model-invocation'] === 'true'
            ? 0
            : Math.ceil(
                (name.length +
                  (kind === 'skill'
                    ? metadataFields.description.slice(0, 1536).length
                    : metadataFields.description.length)) /
                  4 +
                  (kind === 'agent' ? AGENT_OVERHEAD : 4),
              );
        return [
          {
            kind,
            scope,
            name,
            estimatedTokens,
            path: definitionPath,
            movePath:
              kind === 'skill' && basename(definitionPath) === 'SKILL.md'
                ? dirname(definitionPath)
                : definitionPath,
            root,
            aliases: [name, ...(plugin ? [local] : [])],
            valid,
            note: !valid
              ? 'Listing could not be parsed'
              : metadataFields?.['disable-model-invocation'] === 'true'
                ? 'Manual-only; no advertised listing'
                : undefined,
          } as Item,
        ];
      } catch {
        return [];
      }
    });
  // Keep the effective listing once, but retain all fallback copies for a move preview.
  const groups = new Map<string, Item>();
  for (const item of found.sort(
    (left, right) => (left.path ?? '').split(sep).length - (right.path ?? '').split(sep).length,
  )) {
    const effective = groups.get(item.name);
    if (!effective) groups.set(item.name, { ...item, alternates: [] });
    else if (item.path)
      effective.alternates!.push({
        path: item.path,
        valid: item.valid,
        estimatedTokens: item.estimatedTokens,
      });
  }
  return [...groups.values()];
}
export function inventory(cwd: string, userHome: string): Item[] {
  const configRoot = join(userHome, '.claude'),
    rows: Item[] = [];
  for (const [scope, base] of [
    ['user', configRoot],
    ['project', join(cwd, '.claude')],
  ] as const) {
    rows.push(
      ...definitions(join(base, 'agents'), 'agent', scope),
      ...definitions(join(base, 'skills'), 'skill', scope),
      ...definitions(join(base, 'commands'), 'skill', scope),
    );
  }
  const settings = [
    readJson(join(configRoot, 'settings.json')),
    readJson(join(cwd, '.claude', 'settings.json')),
    readJson(join(cwd, '.claude', 'settings.local.json')),
  ];
  const enabled = Object.assign({}, ...settings.map((x) => x.enabledPlugins ?? {})),
    installed = readJson(join(configRoot, 'plugins', 'installed_plugins.json')).plugins ?? {};
  for (const [name, on] of Object.entries(enabled))
    if (on === true) {
      rows.push({
        kind: 'plugin',
        scope: 'plugin',
        name,
        estimatedTokens: null,
        aliases: [name],
        valid: true,
        settingScope:
          settings[2].enabledPlugins?.[name] !== undefined
            ? 'local'
            : settings[1].enabledPlugins?.[name] !== undefined
              ? 'project'
              : 'user',
        note: 'Component listings ranked separately; total overhead unknown',
      });
      for (const entry of installed[name] ?? []) {
        try {
          const root = realpathSync(entry.installPath);
          // Never wander into another working repository while auditing installed plugins.
          if (!within(join(configRoot, 'plugins'), root) && root !== realpathSync(cwd)) continue;
          const manifest = readJson(join(root, '.claude-plugin', 'plugin.json')),
            prefix = manifest.name || name.split('@')[0];
          const roots = (key: string, defaults: string[]) =>
            [
              ...new Set([
                ...defaults,
                ...(Array.isArray(manifest[key])
                  ? manifest[key]
                  : typeof manifest[key] === 'string'
                    ? [manifest[key]]
                    : []),
              ]),
            ]
              .map((definitionPath) => resolve(root, definitionPath))
              .filter((definitionPath) => within(root, definitionPath));
          for (const dir of roots('agents', ['agents']))
            rows.push(...definitions(dir, 'agent', 'plugin', prefix));
          for (const dir of roots('skills', ['skills', 'commands']))
            rows.push(...definitions(dir, 'skill', 'plugin', prefix));
          const mcp = readJson(join(root, '.mcp.json')).mcpServers ?? {};
          for (const server of Object.keys(mcp))
            rows.push({
              kind: 'MCP',
              scope: 'plugin',
              name: `${prefix}:${server}`,
              estimatedTokens: null,
              aliases: [`mcp__plugin_${prefix}_${server}__`, `mcp__${server}__`],
              valid: true,
            });
        } catch {}
      }
    }
  const global = readJson(join(userHome, '.claude.json'));
  const servers = Object.assign(
    {},
    global.mcpServers ?? {},
    global.projects?.[resolve(cwd)]?.mcpServers ?? {},
    readJson(join(cwd, '.mcp.json')).mcpServers ?? {},
  );
  for (const name of Object.keys(servers))
    rows.push({
      kind: 'MCP',
      scope: 'user',
      name,
      estimatedTokens: null,
      aliases: [`mcp__${name}__`],
      valid: true,
    });
  const addText = (
    definitionPath: string,
    name: string,
    scope: Item['scope'],
    kind: 'instructions' | 'memory',
  ) => {
    try {
      const st = lstatSync(definitionPath);
      if (!st.isFile() || st.size > 4 * 1024 * 1024) return;
      let text = readFileSync(definitionPath, 'utf8');
      if (kind === 'memory') text = text.split('\n').slice(0, 200).join('\n').slice(0, 25000);
      rows.push({
        kind,
        scope,
        name,
        estimatedTokens: Math.ceil(text.length / 4),
        aliases: [],
        valid: true,
      });
    } catch {}
  };
  addText(join(configRoot, 'CLAUDE.md'), 'User CLAUDE.md', 'user', 'instructions');
  for (const f of ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'])
    addText(join(cwd, f), `Project ${f}`, 'project', 'instructions');
  for (const [scope, base] of [
    ['user', configRoot],
    ['project', join(cwd, '.claude')],
  ] as const)
    for (const definitionPath of files(join(base, 'rules'))) {
      if (definitionPath.endsWith('.md') && !metadata(readFileSync(definitionPath, 'utf8'))?.paths)
        addText(definitionPath, `${scope} rule ${basename(definitionPath)}`, scope, 'instructions');
    }
  // Only the current project's index. Its path and contents are never returned.
  const projectKey = resolve(cwd).replace(/[^a-zA-Z0-9]/g, '-');
  addText(
    join(configRoot, 'projects', projectKey, 'memory', 'MEMORY.md'),
    'Current project memory index',
    'user',
    'memory',
  );
  return rows.filter(
    (r, i, a) =>
      a.findIndex(
        (x) => x.kind === r.kind && x.name === r.name && x.path === r.path && x.scope === r.scope,
      ) === i,
  );
}
