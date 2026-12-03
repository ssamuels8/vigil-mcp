// Invoked only through paired.mjs. No authentication probes or history copying.
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  cpSync,
  lstatSync,
  realpathSync,
} from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareRuns } from '../src/experiment.ts';
import { validateProfiles } from './profiles.mjs';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const keys = ['input', 'cacheWrite', 'cacheRead', 'output', 'costUsd', 'turns'];
const empty = () => Object.fromEntries(keys.map((k) => [k, 0]));
const add = (a, b) => {
  for (const k of keys) a[k] += b[k];
  return a;
};
const files = (p) =>
  readdirSync(p)
    .filter((n) => !['.git', 'node_modules'].includes(n))
    .sort();
function digest(p) {
  const h = createHash('sha256');
  function walk(d, result = '') {
    for (const n of files(d)) {
      const f = join(d, n),
        step = lstatSync(f);
      h.update(result + n + ':' + step.mode);
      if (step.isSymbolicLink()) throw Error('checkpoint-symlink');
      if (step.isDirectory()) walk(f, result + n + '/');
      else h.update(readFileSync(f));
    }
  }
  walk(p);
  return h.digest('hex');
}
function snapshot(tree, dest) {
  mkdirSync(dest, { mode: 0o700 });
  for (const n of files(tree)) cpSync(join(tree, n), join(dest, n), { recursive: true });
  return digest(dest);
}
function restore(tree, snap) {
  for (const n of files(tree)) rmSync(join(tree, n), { recursive: true, force: true });
  for (const n of files(snap)) cpSync(join(snap, n), join(tree, n), { recursive: true });
  if (digest(tree) !== digest(snap)) throw Error('checkpoint-restore-mismatch');
}
export function summarizeShared(rows, repeats, mode = 'shared') {
  const arms =
    mode === 'setup'
      ? ['normal', 'lighter']
      : mode === 'cold'
        ? ['warm', 'cold', 'compact-cold']
        : ['continue', 'compact', 'fresh'];
  const gated = rows.map((result) => ({
    ...result,
    failed: result.failed || (!result.thresholdReached ? 'threshold-not-reached' : undefined),
  }));
  const compare = (t) =>
    compareRuns(
      gated.filter((result) => [arms[0], t].includes(result.arm)),
      arms[0],
      t,
      repeats,
    );
  return {
    metric: 'reported API cost; subscription savings unknown',
    passMarkPct: 20,
    wholeTask: Object.fromEntries(arms.slice(1).map((a) => [a, compare(a)])),
    remaining:
      mode !== 'setup'
        ? Object.fromEntries(
            arms.slice(1).map((a) => [
              a,
              compareRuns(
                gated
                  .filter((result) => [arms[0], a].includes(result.arm))
                  .map((result) => ({ ...result, costUsd: result.remainingCostUsd })),
                arms[0],
                a,
                repeats,
              ),
            ]),
          )
        : null,
  };
}
export async function runShared() {
  process.umask(0o077);
  const option = (n, d) => {
    const i = process.argv.indexOf('--' + n);
    return i < 0 ? d : process.argv[i + 1];
  };
  const spec = JSON.parse(readFileSync(option('tasks', 'scripts/test1/shared-long.json'), 'utf8'));
  const repeats = Number(option('repeats', 3)),
    setupMode = process.argv.includes('--setup-compare'),
    coldMode = process.argv.includes('--cold'),
    mode = setupMode ? 'setup' : coldMode ? 'cold' : 'shared';
  const idleMinutes = Number(option('idle-minutes', 61));
  if (coldMode && (!Number.isFinite(idleMinutes) || idleMinutes < 60))
    throw Error('Cold experiment needs at least 60 idle minutes; no keep-alive calls');
  const perPrompt = Number(option('prompt-cap', spec.maxBudgetUsd ?? 2)),
    runCap = Number(option('budget', setupMode ? 360 : 240));
  if (
    !Number.isInteger(repeats) ||
    repeats < 3 ||
    repeats > 10 ||
    !(perPrompt > 0) ||
    !(runCap > 0) ||
    !Array.isArray(spec.prefix) ||
    spec.prefix.length < 12 ||
    !Number.isInteger(spec.minPrefix) ||
    spec.minPrefix < 12 ||
    spec.minPrefix > spec.prefix.length ||
    !spec.remaining?.length ||
    !spec.check
  )
    throw Error('invalid-experiment');
  const sessions = repeats * (setupMode ? 2 : coldMode ? 4 : 5),
    maxCalls =
      repeats *
      (setupMode
        ? 2 * (spec.prefix.length + spec.remaining.length)
        : spec.prefix.length + 3 * spec.remaining.length + (coldMode ? 1 : 2));
  // Where the arms branch. 200k is where most of the measured use sits; a lower value is a weaker test and is reported as such.
  const THRESHOLD = Number(option('threshold', spec.threshold ?? 200000));
  if (!Number.isFinite(THRESHOLD) || THRESHOLD < 20000) throw Error('bad-threshold');
  const plan = {
    mode,
    plannedSessions: sessions,
    coldWaitMinutes: coldMode ? idleMinutes : null,
    totalIdleMinutes: coldMode ? idleMinutes * 2 * repeats : 0,
    maxPrompts: maxCalls,
    maxPromptUsd: perPrompt,
    runBudgetUsd: runCap,
    worstCasePromptCapsUsd: maxCalls * perPrompt,
    repeats,
    threshold: THRESHOLD,
    model: option('model', 'sonnet'),
    note: 'Budget is a CLI estimate and may overshoot one request. A cap or short seed makes the comparison incomplete.',
  };
  console.log(JSON.stringify(plan));
  if (!process.argv.includes('--run')) return;
  const repo = realpathSync(resolve(option('repo', '../express-test'))),
    out = resolve(option('out', `results/${mode}-${Date.now()}`));
  const profileMeta = setupMode
    ? validateProfiles(resolve(option('profiles', 'results/setup-profiles')))
    : null;
  const reference = setupMode
    ? JSON.parse(readFileSync(option('reference', 'results/ablate/results.json'), 'utf8')).find(
        (result) => result.arm === 'normal',
      )
    : null;
  if (
    setupMode &&
    (!reference ||
      ['agents', 'skills', 'plugins', 'mcp'].some((k) => !Number.isInteger(reference[k])))
  )
    throw Error(
      'Need a measured normal listing reference with agents, skills, plugins and MCP counts',
    );
  mkdirSync(out, { mode: 0o700 });
  const save = (n, v) =>
    writeFileSync(join(out, n), typeof v === 'string' ? v : JSON.stringify(v, null, 2), {
      mode: 0o600,
    });
  const commit = execFileSync('git', ['-C', repo, 'rev-parse', option('commit', 'HEAD')], {
    encoding: 'utf8',
  }).trim();
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'vigil-shared-'))),
    rows = [];
  let totalCost = 0,
    calls = 0,
    sessionsStarted = 0;
  const reported = new Map(); // session id -> cumulative reported cost (resume and fork both carry it forward)
  const flush = () =>
    save('results.json', {
      plan,
      commit,
      calls,
      sessionsStarted,
      totalCostUsd: totalCost,
      summary: summarizeShared(rows, repeats, mode),
      rows,
    });
  const runShell = (cmd, tree) =>
    spawnSync('bash', ['-lc', cmd], {
      cwd: tree,
      encoding: 'utf8',
      timeout: 1200000,
      maxBuffer: 32e6,
      env: { ...process.env, VIGIL_TEST_REPO: repo, VIGIL_PLUGIN_ROOT: ROOT },
    });
  function invoke(prompt, state, tag, { fork = false, note = false, compact = false } = {}) {
    const allowance = Math.min(perPrompt, runCap - totalCost);
    if (allowance < 0.05) throw Error('run-budget-reached');
    const args = [
      '-p',
      prompt,
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      plan.model,
      '--permission-mode',
      'acceptEdits',
      '--allowedTools',
      note ? 'Read,Grep,Glob' : (spec.tools ?? 'Read,Edit,Write,Grep,Glob,Bash'),
      '--max-budget-usd',
      String(allowance),
    ];
    if (state.id) {
      args.push('--resume', state.id);
      if (fork) args.push('--fork-session');
    } else args.push('--session-id', randomUUID());
    if (setupMode && option('mcp-config'))
      args.push('--strict-mcp-config', '--mcp-config', resolve(option('mcp-config')));
    if (!setupMode)
      args.push(
        '--setting-sources',
        'project',
        '--strict-mcp-config',
        '--mcp-config',
        '{"mcpServers":{}}',
      );
    if (!state.id || fork) sessionsStarted++;
    const old = state.id,
      env = { ...process.env, VIGIL_MCP_HOME: state.home };
    if (state.config) env.CLAUDE_CONFIG_DIR = state.config;
    const result = spawnSync('claude', args, {
      cwd: state.tree,
      env,
      encoding: 'utf8',
      timeout: spec.timeoutMs ?? 600000,
      maxBuffer: 64e6,
    });
    calls++;
    save(tag + '.jsonl', result.stdout || '');
    const events = (result.stdout || '').split('\n').flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return [];
        }
      }),
      end = events.findLast((e) => e.type === 'result');
    const before = state.id ? (reported.get(state.id) ?? 0) : 0,
      callCost = Number.isFinite(end?.total_cost_usd)
        ? Math.max(0, end.total_cost_usd - before)
        : NaN;
    if (Number.isFinite(callCost)) totalCost += callCost;
    // An agent can leave a background command running after its turn has ended. The CLI then waits
    // and is killed at the time limit, although a successful result was already printed. Keep it.
    const timedOut = result.error?.code === 'ETIMEDOUT';
    if (
      (result.status !== 0 && !timedOut) ||
      !end ||
      end.is_error ||
      !Number.isFinite(end.total_cost_usd) ||
      end.total_cost_usd < 0 ||
      !end.usage
    )
      throw Error('missing-or-failed-model-result');
    if (!end.session_id || (fork && end.session_id === old))
      throw Error('session-fork-not-confirmed');
    state.id = end.session_id;
    reported.set(end.session_id, end.total_cost_usd);
    const messages = events.filter(
        (e) => e.type === 'assistant' && e.message?.usage && !e.parent_tool_use_id,
      ),
      last = messages.at(-1)?.message.usage;
    const context = last
      ? last.input_tokens +
        (last.cache_creation_input_tokens ?? 0) +
        (last.cache_read_input_tokens ?? 0)
      : null;
    const models = Object.keys(end.modelUsage ?? {})
      .sort()
      .join(',');
    if (!models) throw Error('missing-model-identity');
    const u = end.usage,
      counts = {
        input: u.input_tokens,
        cacheWrite: u.cache_creation_input_tokens ?? 0,
        cacheRead: u.cache_read_input_tokens ?? 0,
        output: u.output_tokens,
        costUsd: callCost,
        turns: end.num_turns,
      };
    if (Object.values(counts).some((v) => !Number.isFinite(v) || v < 0))
      throw Error('missing-usage');
    // Without an observed boundary and paid summarization, do not treat /compact as a free success.
    const compacted = events.some((e) => e.type === 'system' && e.subtype === 'compact_boundary');
    if (compact && (!compacted || counts.costUsd <= 0))
      throw Error('compaction-or-cost-not-confirmed');
    const first = messages[0]?.message.usage;
    return {
      ...counts,
      context,
      firstUsage: first ?? null,
      firstContext: first
        ? first.input_tokens +
          (first.cache_creation_input_tokens ?? 0) +
          (first.cache_read_input_tokens ?? 0)
        : null,
      models,
      text: end.result,
      compacted,
      init: events.find((e) => e.type === 'system' && e.subtype === 'init'),
    };
  }
  function grade(tree, tag) {
    const result = runShell(spec.check, tree);
    save(tag + '.check.json', {
      status: result.status,
      signal: result.signal,
      error: result.error?.code ?? null,
    });
    save(tag + '.check.txt', (result.stdout || '') + (result.stderr || ''));
    save(
      tag + '.diff',
      execFileSync('git', ['-C', tree, 'diff', '--binary'], { encoding: 'utf8', maxBuffer: 32e6 }),
    );
    return result.status === 0;
  }
  try {
    for (let repeat = 1; repeat <= repeats; repeat++) {
      const tree = join(work, 'tree-' + repeat);
      execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', tree, commit]);
      try {
        const result = runShell(spec.setup, tree);
        save(repeat + '.setup.txt', (result.stdout || '') + (result.stderr || ''));
        if (result.status !== 0) throw Error('setup-failed');
        const pristine = join(work, 'pristine-' + repeat);
        snapshot(tree, pristine);
        if (setupMode) {
          for (const arm of repeat % 2 ? ['normal', 'lighter'] : ['lighter', 'normal']) {
            restore(tree, pristine);
            const home = join(out, `${repeat}-${arm}-home`);
            mkdirSync(home, { mode: 0o700 });
            const state = {
                tree,
                home,
                config: resolve(option('profiles', 'results/setup-profiles'), arm),
              },
              row = {
                ...empty(),
                task: 'long',
                arm,
                repeat,
                success: false,
                thresholdReached: false,
                prompts: [],
                models: [],
              };
            rows.push(row);
            try {
              for (const [i, p] of [...spec.prefix, ...spec.remaining].entries()) {
                const step = invoke(p, state, `${repeat}-${arm}-${i}`);
                add(row, step);
                if (i === 0) {
                  row.firstResume = {
                    context: step.firstContext,
                    usage: step.firstUsage,
                    costUsd: step.costUsd,
                  };
                  if (coldMode) {
                    const observed =
                      arm === 'warm'
                        ? step.firstUsage?.cache_read_input_tokens
                        : step.firstUsage?.cache_creation_input_tokens;
                    if (!step.firstContext || (observed ?? 0) < step.firstContext / 2)
                      throw Error(
                        arm === 'warm' ? 'warm-cache-not-observed' : 'cold-cache-not-observed',
                      );
                  }
                }
                row.prompts.push(step.context);
                row.models.push(step.models);
                if (i < spec.prefix.length && step.context >= THRESHOLD)
                  row.thresholdReached = true;
                if (i === 0) {
                  row.firstContext = step.firstContext;
                  row.init = {
                    agents: step.init?.agents?.length,
                    skills: step.init?.skills?.length,
                    plugins: step.init?.plugins?.length,
                    mcp: step.init?.mcp_servers?.length,
                  };
                  const expected = {
                    agents:
                      reference.agents -
                      (arm === 'lighter'
                        ? profileMeta.removedKinds.filter((k) => k === 'agent').length
                        : 0),
                    skills:
                      reference.skills -
                      (arm === 'lighter'
                        ? profileMeta.removedKinds.filter((k) => k === 'skill').length
                        : 0),
                    plugins: reference.plugins,
                    mcp: reference.mcp,
                  };
                  if (Object.keys(expected).some((k) => row.init[k] !== expected[k]))
                    throw Error('profile-listing-does-not-match-reference');
                }
              }
              row.model = [...new Set(row.models)].sort().join('|');
              row.success = grade(tree, `${repeat}-${arm}`);
            } catch (e) {
              row.failed = e.message;
              throw e;
            } finally {
              validateProfiles(resolve(option('profiles', 'results/setup-profiles')));
              flush();
            }
          }
        } else {
          const home = join(out, `${repeat}-seed-home`);
          mkdirSync(home, { mode: 0o700 });
          const seed = { tree, home },
            prefix = empty(),
            models = new Set();
          let threshold = false,
            prefixPrompts = 0,
            context = null;
          for (const p of spec.prefix) {
            const step = invoke(p, seed, `${repeat}-seed-${prefixPrompts++}`);
            add(prefix, step);
            models.add(step.models);
            context = step.context;
            if (prefixPrompts >= spec.minPrefix && context >= THRESHOLD) {
              threshold = true;
              break;
            }
          }
          if (!threshold) {
            rows.push({
              ...prefix,
              task: 'long',
              arm: 'continue',
              repeat,
              success: false,
              thresholdReached: false,
              failed: 'threshold-not-reached',
              prefixPrompts,
              context,
            });
            flush();
            throw Error('threshold-not-reached');
          }
          const snap = join(work, 'checkpoint-' + repeat),
            hash = snapshot(tree, snap);
          snapshot(tree, join(out, `${repeat}-checkpoint`));
          const order = coldMode
            ? ['warm', 'cold', 'compact-cold']
            : ['continue', 'compact', 'fresh'];
          for (const arm of [
            ...order.slice(coldMode ? 0 : (repeat - 1) % 3),
            ...order.slice(0, coldMode ? 0 : (repeat - 1) % 3),
          ]) {
            restore(tree, snap);
            const armHome = join(out, `${repeat}-${arm}-home`);
            mkdirSync(armHome, { mode: 0o700 });
            const state = { tree, home: armHome, id: seed.id };
            const row = {
                ...empty(),
                task: 'long',
                arm,
                repeat,
                success: false,
                thresholdReached: true,
                seedSession: seed.id,
                checkpointHash: hash,
                prefixPrompts,
                checkpointContext: context,
                prompts: [],
              },
              armModels = new Set(models);
            rows.push(row);
            let fork = true,
              paste = '';
            try {
              if (arm === 'compact' || arm === 'compact-cold') {
                const step = invoke(
                  '/compact Preserve goals, decisions and reasons, file locations, verification outcomes, ruled-out approaches and unfinished work.',
                  state,
                  `${repeat}-compact-action`,
                  { fork: true, compact: true },
                );
                add(row, step);
                armModels.add(step.models);
                fork = false;
              }
              if (arm === 'fresh') {
                const step = invoke(
                  'Write only a restart note, under 3000 characters. Include goal; decisions with reasons; changed files with line ranges; exact test commands and observed results; ruled-out approaches; next steps and unverified work. Use this conversation. Do not edit files or run commands.',
                  state,
                  `${repeat}-handoff`,
                  { fork: true, note: true },
                );
                add(row, step);
                armModels.add(step.models);
                if (
                  typeof step.text !== 'string' ||
                  step.text.length < 30 ||
                  step.text.length > 3000 ||
                  digest(tree) !== hash
                )
                  throw Error('invalid-handoff-or-changed-checkpoint');
                mkdirSync(join(armHome, 'handoffs'), { mode: 0o700 });
                writeFileSync(join(armHome, 'handoffs', 'restart.md'), step.text, { mode: 0o600 });
                paste = 'Continue from this note:\n' + step.text + '\n\n';
                state.id = undefined;
                fork = false;
              }
              if (coldMode && arm !== 'warm') {
                const waitStarted = Date.now();
                console.log(
                  JSON.stringify({
                    repeat,
                    arm,
                    waitingMinutes: idleMinutes,
                    modelCallsDuringWait: 0,
                  }),
                );
                while (Date.now() - waitStarted < idleMinutes * 60000)
                  await delay(Math.min(30000, idleMinutes * 60000 - (Date.now() - waitStarted)));
                row.idleMs = Date.now() - waitStarted;
              }
              for (const [i, p] of spec.remaining.entries()) {
                const step = invoke((i === 0 ? paste : '') + p, state, `${repeat}-${arm}-${i}`, {
                  fork: i === 0 && fork,
                });
                add(row, step);
                if (i === 0) {
                  row.firstResume = {
                    context: step.firstContext,
                    usage: step.firstUsage,
                    costUsd: step.costUsd,
                  };
                  if (coldMode) {
                    const observed =
                      arm === 'warm'
                        ? step.firstUsage?.cache_read_input_tokens
                        : step.firstUsage?.cache_creation_input_tokens;
                    if (!step.firstContext || (observed ?? 0) < step.firstContext / 2)
                      throw Error(
                        arm === 'warm' ? 'warm-cache-not-observed' : 'cold-cache-not-observed',
                      );
                  }
                }
                row.prompts.push(step.context);
                armModels.add(step.models);
              }
              row.success = grade(tree, `${repeat}-${arm}`);
            } catch (e) {
              row.failed = e.message;
              throw e;
            } finally {
              row.remainingCostUsd = row.costUsd;
              row.prefixCostUsd = prefix.costUsd;
              add(row, prefix);
              row.model = [...armModels].sort().join('|');
              flush();
            }
          }
        }
      } finally {
        spawnSync('git', ['-C', repo, 'worktree', 'remove', '--force', tree]);
      }
    }
  } catch (e) {
    save('stopped.json', { reason: e.message });
    console.error('Stopped: ' + e.message);
    process.exitCode = 1;
  } finally {
    flush();
    rmSync(work, { recursive: true, force: true });
  }
  console.log(JSON.stringify(summarizeShared(rows, repeats, mode)));
}
