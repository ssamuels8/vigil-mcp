import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

test(
  'package: shipped bundle runs without node_modules in a copied path containing spaces',
  { skip: !process.env.VIGIL_HOOK },
  () => {
    // A bundle-specific assertion runs after the source/typecheck gate rebuilds dist.
    const base = resolve(import.meta.dirname, '..'),
      dir = mkdtempSync(join(tmpdir(), 'vigil fresh clone ')),
      pkg = join(dir, 'plugin'),
      repo = join(dir, 'project'),
      home = join(dir, 'home');
    mkdirSync(pkg);
    mkdirSync(repo);
    mkdirSync(home);
    try {
      for (const name of ['dist', 'hooks', '.claude-plugin', 'package.json'])
        cpSync(join(base, name), join(pkg, name), { recursive: true });
      writeFileSync(join(home, 'config.json'), JSON.stringify({ outlines: true, welcome: false }));
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
          stdio: 'pipe',
        });
      git('init', '-q', '-b', 'main');
      const file = join(repo, 'long file.ts');
      writeFileSync(
        file,
        Array.from(
          { length: 25 },
          (_, i) =>
            `export function f${i}(x:number){\n${'x += 123456789; // substantial body text for the outline size threshold\n'.repeat(8)}return x;\n}`,
        ).join('\n'),
      );
      git('add', '.');
      git('commit', '-qm', 'fixture');
      const r = spawnSync(process.execPath, [join(pkg, 'dist', 'hook.js')], {
        cwd: repo,
        input: JSON.stringify({
          session_id: 's',
          hook_event_name: 'PreToolUse',
          tool_name: 'Read',
          cwd: repo,
          tool_input: { file_path: file },
        }),
        encoding: 'utf8',
        env: { ...process.env, VIGIL_MCP_HOME: home },
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
      const d = spawnSync(process.execPath, [join(pkg, 'dist', 'cli.js'), 'doctor', '--json'], {
        encoding: 'utf8',
        env: { ...process.env, VIGIL_MCP_HOME: home },
      });
      assert.equal(d.status, 0, d.stderr);
      assert.equal(JSON.parse(d.stdout).hooksPackaged, true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
