#!/usr/bin/env node
// Explicit paid experiment runner; never called by the plugin. See docs/experiments.md.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
  rmSync,
  readdirSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareRuns } from '../src/experiment.ts';
if (
  process.argv.includes('--shared') ||
  process.argv.includes('--setup-compare') ||
  process.argv.includes('--cold')
) {
  await (await import('./shared-session.mjs')).runShared();
} else {
  const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const option = (name, fallback) => {
    const i = process.argv.indexOf(`--${name}`);
    return i < 0 ? fallback : process.argv[i + 1];
  };
  const repo = option('repo') && resolve(option('repo')),
    tasksFile = option('tasks');
  if (!repo || !tasksFile) {
    console.error(
      'usage: node scripts/paired.mjs --repo PATH --tasks JSON [--repeats 3] [--arms off,on|normal,audited] [--audited-settings JSON] [--model sonnet] [--dry-run]',
    );
    process.exit(2);
  }
  const spec = JSON.parse(readFileSync(tasksFile, 'utf8')),
    repeats = Number(option('repeats', 3));
  const arms = option('arms', 'off,on').split(','),
    model = option('model', 'sonnet');
  if (
    !Number.isInteger(repeats) ||
    repeats < 3 ||
    repeats > 10 ||
    arms.length !== 2 ||
    arms.some(
      (a) =>
        !['off', 'on', 'normal', 'audited', 'continue', 'fresh', 'standard', 'concise'].includes(a),
    )
  )
    throw new Error('Use 3–10 repeats and two supported arms');
  if (
    !Array.isArray(spec.tasks) ||
    !spec.tasks.length ||
    spec.tasks.some(
      (t) =>
        !/^[-\w]+$/.test(t.id) ||
        !((Array.isArray(t.prompts) && t.prompts.length) || typeof t.prompt === 'string'),
    )
  )
    throw new Error('Invalid tasks');
  if (new Set(spec.tasks.map((t) => t.id)).size !== spec.tasks.length)
    throw new Error('Duplicate task IDs');
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', option('commit', 'HEAD')], {
    encoding: 'utf8',
  }).trim();
  const out = resolve(option('out', `results/paired-${Date.now()}`));
  const save = (name, data) =>
    writeFileSync(
      join(out, name),
      typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      { mode: 0o600 },
    );
  const planned = spec.tasks.length * repeats * arms.length;
  console.log(
    JSON.stringify({
      tasks: spec.tasks.length,
      repeats,
      arms,
      plannedSessions: planned,
      maxPromptUsd: spec.maxBudgetUsd ?? 2,
      model,
    }),
  );
  if (!process.argv.includes('--run') || process.argv.includes('--dry-run')) {
    console.log(
      JSON.stringify({ tasks: spec.tasks.length, repeats, arms, plannedSessions: planned, model }),
    );
    process.exit(0);
  }
  mkdirSync(out, { mode: 0o700 });
  let audited;
  if (arms.includes('audited')) {
    if (!option('audited-settings')) {
      save('results.json', {
        blocked: 'audited-settings-required',
        plannedSessions: planned,
        modelSessions: 0,
        pass: false,
        savingPct: null,
      });
      console.log('Blocked: supply the explicit CLI-only settings delta from your audit.');
      process.exit(1);
    }
    audited = JSON.parse(readFileSync(option('audited-settings'), 'utf8'));
    if (
      !audited ||
      typeof audited !== 'object' ||
      Object.keys(audited).some((k) => k !== 'enabledPlugins') ||
      !audited.enabledPlugins ||
      Object.values(audited.enabledPlugins).some((v) => v !== false)
    )
      throw new Error('Audit delta may only disable selected plugins');
  }
  // Authentication is deliberately left to the user's terminal. No probes or workarounds.
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'vigil-paired-'))),
    rows = [];
  let invocations = 0;
  const runShell = (cmd, cwd) =>
    spawnSync('bash', ['-lc', cmd], {
      cwd,
      encoding: 'utf8',
      timeout: 1200000,
      maxBuffer: 16e6,
      env: { ...process.env, VIGIL_TEST_REPO: repo, VIGIL_PLUGIN_ROOT: PLUGIN },
    });
  function run(task, arm, repeat) {
    const name = `${task.id}-${arm}-${repeat}`,
      tree = join(work, name),
      home = join(work, `${name}-home`);
    execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', tree, commit]);
    mkdirSync(home, { mode: 0o700 });
    const row = {
      task: task.id,
      arm,
      repeat,
      success: null,
      input: 0,
      cacheWrite: 0,
      cacheRead: 0,
      output: 0,
      weighted: 0,
      costUsd: 0,
      turns: 0,
      prompts: [],
      calls: { readsWhole: 0, readsRanged: 0, greps: 0, bash: 0 },
    };
    const models = new Set(),
      seenMessages = new Set();
    let id = randomUUID();
    try {
      if (spec.setup) {
        const r = runShell(spec.setup, tree);
        save(`${name}.setup.txt`, r.stdout + r.stderr);
        if (r.status !== 0) throw new Error('setup-failed');
      }
      // Experimental flags only affect this throwaway run's private Vigil home.
      writeFileSync(
        join(home, 'config.json'),
        JSON.stringify(spec.vigilConfig ?? { welcome: false }),
        { mode: 0o600 },
      );
      const prompts = task.prompts ?? [task.prompt];
      for (let i = 0; i < prompts.length; i++) {
        let prompt = prompts[i],
          fresh = false;
        if (i === 0) row.sessionCost = 0;
        if (arm === 'fresh' && i === task.restartAt) {
          // A caller-supplied handoff generated in the prefix is required, never guessed by the harness.
          const notes = task.handoff
            ? [task.handoff]
            : readdirSync(join(home, 'handoffs'))
                .filter((n) => n.endsWith('.md'))
                .map((n) => join('handoffs', n));
          if (notes.length !== 1) throw new Error('one-handoff-required');
          const note = resolve(home, notes[0]);
          if (!note.startsWith(home + '/')) throw new Error('invalid-handoff');
          const text = readFileSync(note, 'utf8');
          if (text.length > 12000) throw new Error('handoff-too-large');
          prompt = `Continue from this explicit handoff:\n${text}\n\n${prompt}`;
          id = randomUUID();
          fresh = true;
          row.sessionCost = 0;
        }
        const args = [
          '-p',
          prompt,
          '--output-format',
          'stream-json',
          '--verbose',
          '--model',
          model,
          '--permission-mode',
          'acceptEdits',
          '--allowedTools',
          spec.tools ?? 'Read,Edit,Write,Grep,Glob,Bash',
          '--max-budget-usd',
          String(spec.maxBudgetUsd ?? 2),
        ];
        args.push(i === 0 || fresh ? '--session-id' : '--resume', id);
        if (['off', 'on', 'continue', 'fresh', 'standard', 'concise'].includes(arm))
          args.push(
            '--setting-sources',
            'project',
            '--strict-mcp-config',
            '--mcp-config',
            '{"mcpServers":{}}',
          );
        if (['on', 'continue', 'fresh'].includes(arm)) args.push('--plugin-dir', PLUGIN);
        if (arm === 'concise')
          args.push(
            '--append-system-prompt',
            'Keep user-visible prose concise. Preserve necessary code, verification, uncertainty and task quality. Do not skip tests or shorten tool arguments.',
          );
        if (arm === 'audited') args.push('--settings', JSON.stringify(audited));
        invocations++;
        const r = spawnSync('claude', args, {
          cwd: tree,
          encoding: 'utf8',
          timeout: spec.timeoutMs ?? 300000,
          maxBuffer: 64e6,
          env: { ...process.env, VIGIL_MCP_HOME: home },
        });
        // These are newly authorized test sessions, never copied from past-session logs.
        save(`${name}-${i}.jsonl`, r.stdout || '');
        const es = (r.stdout || '').split('\n').flatMap((l) => {
            try {
              return [JSON.parse(l)];
            } catch {
              return [];
            }
          }),
          end = es.find((e) => e.type === 'result');
        if (r.status !== 0 || !end || end.is_error)
          throw new Error(r.error?.code === 'ETIMEDOUT' ? 'timeout' : 'model-run-failed');
        const u = end.usage ?? {};
        for (const [k, v] of Object.entries(end.modelUsage ?? {}))
          if (v && typeof v === 'object') models.add(k);
        const step = {
          input: u.input_tokens ?? 0,
          cacheWrite: u.cache_creation_input_tokens ?? 0,
          cacheRead: u.cache_read_input_tokens ?? 0,
          output: u.output_tokens ?? 0,
          costUsd: Math.max(0, (end.total_cost_usd ?? 0) - row.sessionCost),
          turns: end.num_turns ?? 0,
        };
        row.sessionCost = end.total_cost_usd ?? 0; // reported cost is cumulative per session
        // Result usage is per CLI invocation; message IDs independently check resumed request counts.
        let newMessages = 0;
        for (const e of es) {
          const m = e.message;
          if (e.type !== 'assistant' || !m?.id || seenMessages.has(m.id)) continue;
          seenMessages.add(m.id);
          newMessages++;
          for (const c of Array.isArray(m.content) ? m.content : []) {
            if (c.type !== 'tool_use') continue;
            if (c.name === 'Read')
              row.calls[
                c.input?.offset != null || c.input?.limit != null ? 'readsRanged' : 'readsWhole'
              ]++;
            if (c.name === 'Bash') row.calls.bash++;
            if (c.name === 'Grep') row.calls.greps++;
          }
        }
        row.prompts.push({ ...step, newMessages, fresh });
        for (const k of Object.keys(step)) row[k] += step[k];
      }
      if (Number.isInteger(task.restartAt))
        row.remaining = row.prompts
          .slice(task.restartAt)
          .reduce((a, p) => ({ costUsd: a.costUsd + p.costUsd, turns: a.turns + p.turns }), {
            costUsd: 0,
            turns: 0,
          });
      row.model = [...models].sort().join(',');
      row.weighted = row.input + row.cacheWrite * 1.25 + row.cacheRead * 0.1 + row.output * 5;
      execFileSync('git', ['-C', tree, 'add', '-A']);
      save(
        `${name}.diff`,
        execFileSync('git', ['-C', tree, 'diff', '--cached'], {
          encoding: 'utf8',
          maxBuffer: 32e6,
        }),
      );
      if (task.check) {
        const c = runShell(task.check, tree);
        save(`${name}.check.json`, {
          status: c.status,
          signal: c.signal,
          error: c.error?.code ?? null,
        });
        save(`${name}.check.txt`, (c.stdout || '') + (c.stderr || ''));
        row.success = c.status === 0;
      }
      const v = spawnSync('node', [join(PLUGIN, 'dist', 'cli.js'), '--json'], {
        encoding: 'utf8',
        env: { ...process.env, VIGIL_MCP_HOME: home },
      });
      try {
        row.vigil = JSON.parse(v.stdout);
      } catch {}
      return row;
    } catch (e) {
      row.failed = String(e.message);
      row.success = false;
      return row;
    } finally {
      spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', tree]);
    }
  }
  try {
    for (const task of spec.tasks)
      for (let repeat = 1; repeat <= repeats; repeat++)
        for (const arm of repeat % 2 ? arms : [...arms].reverse()) {
          const row = run(task, arm, repeat);
          rows.push(row);
          console.log(
            JSON.stringify({
              task: task.id,
              arm,
              repeat,
              success: row.success,
              costUsd: row.costUsd,
              turns: row.turns,
              failed: row.failed ?? null,
            }),
          );
          save('results.json', {
            commit,
            model,
            plannedSessions: planned,
            cliInvocations: invocations,
            summary: compareRuns(rows, arms[0], arms[1], spec.tasks.length * repeats),
            rows,
          });
          if (row.failed)
            throw new Error(
              'Experiment stopped after a failed run; partial pairs cannot establish savings.',
            );
        }
    console.log(
      JSON.stringify(compareRuns(rows, arms[0], arms[1], spec.tasks.length * repeats), null, 2),
    );
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
