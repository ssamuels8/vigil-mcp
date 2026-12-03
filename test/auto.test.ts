import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  applyChoice,
  queueHint,
  readState,
  settingsPath,
  switchOff,
  takeNotice,
} from '../src/autocompact.ts';
import { chooseWindow, DEFAULT_WINDOW, type Choice } from '../src/optimal.ts';
import type { History, Turn } from '../src/usage.ts';

const hook = resolve(process.env.VIGIL_HOOK || join(import.meta.dirname, '../src/hook.ts'));

function history(turns: Turn[]): History {
  return {
    agentCounts: new Map(),
    skillCounts: new Map(),
    unknownAgents: 0,
    unknownSkills: 0,
    firstTime: null,
    lastTime: null,
    turns,
    compactions: [],
    files: 1,
    unreadable: 0,
    malformed: 0,
    toolCounts: new Map(),
  };
}

/** Sessions that start at `start` tokens and grow by `step` each request. */
function growing(sessions: number, requests: number, start: number, step: number): Turn[] {
  const turns: Turn[] = [];
  for (let session = 0; session < sessions; session++)
    for (let index = 0; index < requests; index++) {
      const context = start + index * step;
      turns.push({
        input: 10,
        cacheWrite: step,
        cacheRead: context - step,
        output: 300,
        context,
        time: index,
        subagent: false,
        session,
        index,
        gap: null,
      });
    }
  return turns;
}

/** A private Vigil folder and a pretend Claude folder, so no real setting is ever touched. */
function sandbox<T>(run: (claude: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'vigil-auto-'));
  const claude = join(root, 'claude');
  mkdirSync(claude);
  const before = { home: process.env.VIGIL_MCP_HOME, dir: process.env.CLAUDE_CONFIG_DIR };
  process.env.VIGIL_MCP_HOME = join(root, 'vigil');
  process.env.CLAUDE_CONFIG_DIR = claude;
  try {
    return run(claude);
  } finally {
    if (before.home === undefined) delete process.env.VIGIL_MCP_HOME;
    else process.env.VIGIL_MCP_HOME = before.home;
    if (before.dir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = before.dir;
    rmSync(root, { recursive: true, force: true });
  }
}

const choice = (window: number): Choice => ({
  window,
  basis: 'history',
  change: -0.4,
  compactionsPerSession: 1.5,
  sessions: 20,
  requests: 4000,
  table: [],
});

test('window: too little history gives the cautious default, never a guess', () => {
  const picked = chooseWindow(history(growing(2, 20, 30_000, 2_000)));
  assert.equal(picked.basis, 'default');
  assert.equal(picked.window, DEFAULT_WINDOW);
  assert.equal(picked.change, null);
});

test('window: long sessions are modelled, and the largest nearly-cheapest window is chosen', () => {
  const picked = chooseWindow(history(growing(6, 200, 30_000, 3_000)));
  assert.equal(picked.basis, 'history');
  assert.ok(picked.change! < -0.2, 'compacting long sessions must model as cheaper');
  const cheapest = Math.min(...picked.table.map((row) => row.weighted));
  const chosen = picked.table.find((row) => row.window === picked.window)!;
  const smaller = picked.table.filter((row) => row.window < picked.window);
  assert.ok(chosen.weighted >= cheapest);
  assert.ok(smaller.every((row) => row.compactions > chosen.compactions));
});

test('window: a large fixed start-up context pushes the window up, so compaction cannot thrash', () => {
  const picked = chooseWindow(history(growing(6, 200, 90_000, 3_000)));
  assert.ok(picked.window >= 225_000, `window ${picked.window} leaves too little room above 90k`);
});

test('window: the one already in place is kept while it is nearly the cheapest', () => {
  const past = history(growing(6, 200, 30_000, 3_000));
  const fresh = chooseWindow(past);
  const other = fresh.table.find(
    (row) => row.window !== fresh.window && row.window >= 125_000 && row.window <= 200_000,
  )!;
  const cheapest = Math.min(...fresh.table.map((row) => row.weighted));
  const actual =
    fresh.table.find((row) => row.window === fresh.window)!.weighted / (1 + fresh.change!);
  const near = (other.weighted - cheapest) / actual <= 0.05;
  assert.equal(chooseWindow(past, other.window).window, near ? other.window : fresh.window);
  assert.equal(chooseWindow(past, 123).window, fresh.window, 'an unknown value is not kept');
});

test('window: subagent requests are not part of the model', () => {
  const turns = growing(6, 200, 30_000, 3_000).map((turn) => ({ ...turn, subagent: true }));
  assert.equal(chooseWindow(history(turns)).basis, 'default');
});

test('apply: sets one key, keeps the rest, says so once, and off restores the file exactly', () =>
  sandbox((claude) => {
    const file = join(claude, 'settings.json');
    writeFileSync(file, JSON.stringify({ model: 'x', hooks: { Stop: [] } }, null, 2) + '\n');
    const original = readFileSync(file, 'utf8');

    assert.equal(applyChoice(choice(150_000)).outcome, 'set');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      model: 'x',
      hooks: { Stop: [] },
      autoCompactWindow: 150_000,
    });
    assert.match(
      takeNotice()!,
      /set auto-compact to 150k \(was auto.*40% less use than leaving it.*\/vigil:auto off/,
    );
    assert.equal(takeNotice(), null, 'the line is shown once');

    assert.equal(applyChoice(choice(150_000)).outcome, 'already set');
    assert.equal(applyChoice(choice(200_000)).outcome, 'set', 'a new best window replaces our own');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).autoCompactWindow, 200_000);
    assert.equal(takeNotice(), null, 'a later adjustment is quiet');

    assert.match(switchOff().outcome, /previous value restored/);
    assert.equal(readFileSync(file, 'utf8'), original);
    assert.equal(applyChoice(choice(150_000)).outcome, 'switched off');
    assert.equal(readFileSync(file, 'utf8'), original);
  }));

test('apply: a value the person set, an unreadable file, or an overriding variable is left alone', () =>
  sandbox((claude) => {
    const file = join(claude, 'settings.json');
    writeFileSync(file, JSON.stringify({ autoCompactWindow: 300_000 }));
    assert.match(applyChoice(choice(150_000)).outcome, /you set autoCompactWindow yourself/);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).autoCompactWindow, 300_000);
    assert.equal(readState().notice, null);

    writeFileSync(file, '{ // comment\n "model": "x" }');
    assert.match(applyChoice(choice(150_000)).outcome, /not plain JSON/);
    assert.equal(readFileSync(file, 'utf8'), '{ // comment\n "model": "x" }');

    writeFileSync(file, '{}');
    process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = '250000';
    try {
      assert.match(applyChoice(choice(150_000)).outcome, /overrides the setting/);
      assert.equal(readFileSync(file, 'utf8'), '{}');
    } finally {
      delete process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW;
    }
  }));

test('apply: if the person changes the value after us, off leaves their value in place', () =>
  sandbox((claude) => {
    const file = join(claude, 'settings.json');
    writeFileSync(file, '{}');
    applyChoice(choice(150_000));
    writeFileSync(file, JSON.stringify({ autoCompactWindow: 400_000 }));
    assert.match(applyChoice(choice(150_000)).outcome, /you set autoCompactWindow yourself/);
    assert.match(switchOff().outcome, /left as it is/);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).autoCompactWindow, 400_000);
  }));

test('apply: a private Vigil folder with no Claude folder named never reaches real settings', () => {
  const root = mkdtempSync(join(tmpdir(), 'vigil-auto-private-'));
  const before = { home: process.env.VIGIL_MCP_HOME, dir: process.env.CLAUDE_CONFIG_DIR };
  process.env.VIGIL_MCP_HOME = root;
  delete process.env.CLAUDE_CONFIG_DIR;
  try {
    assert.equal(settingsPath(), null);
    assert.match(applyChoice(choice(150_000)).outcome, /private test folder/);
  } finally {
    if (before.home === undefined) delete process.env.VIGIL_MCP_HOME;
    else process.env.VIGIL_MCP_HOME = before.home;
    if (before.dir !== undefined) process.env.CLAUDE_CONFIG_DIR = before.dir;
    rmSync(root, { recursive: true, force: true });
  }
});

test('hint: unused agents are mentioned once ever, only when they are heavy, never over another line', () =>
  sandbox((claude) => {
    writeFileSync(join(claude, 'settings.json'), '{}');
    assert.equal(queueHint({ count: 2, tokens: 900 }), false, 'too small to mention');
    applyChoice(choice(150_000));
    assert.equal(queueHint({ count: 40, tokens: 9_000 }), false, 'another line is still owed');
    takeNotice();
    assert.equal(queueHint({ count: 40, tokens: 9_000 }), true);
    assert.match(takeNotice()!, /40 agents you have not used add about 9k tokens.*\/vigil:audit/);
    assert.equal(queueHint({ count: 40, tokens: 9_000 }), false, 'never repeated');
  }));

const runHook = (input: object, env: Record<string, string>) =>
  spawnSync(process.execPath, [hook], {
    encoding: 'utf8',
    input: JSON.stringify(input),
    env: { ...process.env, ...env },
  });

test('hook: PreCompact hands over what to keep, unless the person gave their own instructions', () => {
  const root = mkdtempSync(join(tmpdir(), 'vigil-precompact-'));
  try {
    const env = { VIGIL_MCP_HOME: root };
    const auto = runHook({ hook_event_name: 'PreCompact', trigger: 'auto', session_id: 's' }, env);
    assert.equal(auto.status, 0);
    assert.match(
      auto.stdout,
      /decisions made and the reason[\s\S]*line ranges[\s\S]*not been verified/,
    );
    assert.ok(auto.stdout.length < 10_000);
    const own = runHook(
      {
        hook_event_name: 'PreCompact',
        trigger: 'manual',
        custom_instructions: 'keep the API notes',
      },
      env,
    );
    assert.equal(own.stdout, '');
    writeFileSync(join(root, 'config.json'), JSON.stringify({ compactGuide: false }));
    assert.equal(runHook({ hook_event_name: 'PreCompact', trigger: 'auto' }, env).stdout, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('hook: a session start shows the owed line once, as a terminal notice only', () =>
  sandbox((claude) => {
    writeFileSync(join(claude, 'settings.json'), '{}');
    applyChoice(choice(150_000)); // also stamps the daily check, so the hook starts no calculation
    const env = {
      VIGIL_MCP_HOME: process.env.VIGIL_MCP_HOME!,
      CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR!,
    };
    const input = { hook_event_name: 'SessionStart', session_id: 's', source: 'startup' };
    const first = runHook(input, env);
    assert.equal(first.status, 0);
    assert.deepEqual(Object.keys(JSON.parse(first.stdout)), ['terminalSequence']);
    assert.match(JSON.parse(first.stdout).terminalSequence, /set auto-compact to 150k/);
    assert.equal(runHook(input, env).stdout, '');
    assert.equal(runHook({ ...input, agent_id: 'sub' }, env).stdout, '');
  }));
