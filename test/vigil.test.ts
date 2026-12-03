import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CAP_TRIGGER, planCut, renderCut } from '../src/cap.ts';
import { isRangeRead, parseCat, parseSedRanges } from '../src/cat.ts';
import { summarize } from '../src/cli.ts';
import { checkSettled } from '../src/git.ts';
import { render } from '../src/outline/index.ts';
import { outlinePy } from '../src/outline/py.ts';
import { outlineTs } from '../src/outline/ts.ts';

// `npm run test:dist` points this at the shipped bundle.
const HOOK = join(import.meta.dirname, '..', process.env.VIGIL_HOOK ?? 'src/hook.ts');
const tmp = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `vigil-${name}-`)));

function repo() {
  const dir = tmp('repo');
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      stdio: 'pipe',
    });
  git('init', '-q', '-b', 'main');
  return { dir, git };
}

/** A TypeScript file with `n` functions of 10 lines each. */
const bigTs = (n = 20) =>
  Array.from({ length: n }, (_, i) =>
    [
      `export function fn${i}(a: number): number {`,
      ...Array.from({ length: 8 }, (_, k) => `  a += ${i * 10 + k};`),
      '}',
    ].join('\n'),
  ).join('\n') + '\n';

function hook(home: string, input: Record<string, unknown>) {
  writeFileSync(join(home, 'config.json'), JSON.stringify({ outlines: true, cap: true }));
  const r = spawnSync('node', [HOOK], {
    input: JSON.stringify({ session_id: 's1', ...input }),
    encoding: 'utf8',
    env: { ...process.env, VIGIL_MCP_HOME: home },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

const read = (cwd: string, file: string, extra = {}) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Read',
  cwd,
  tool_input: { file_path: file, ...extra },
});

// ---------- settled versus active ----------

test('settled: committed and clean on the default branch', () => {
  const { dir, git } = repo();
  const f = join(dir, 'a.ts');
  writeFileSync(f, bigTs());
  assert.deepEqual(checkSettled(f), { settled: false, reason: 'not tracked' });
  git('add', '.');
  assert.equal(checkSettled(f).settled, false, 'staged but uncommitted is active');
  git('commit', '-qm', 'init');
  assert.equal(checkSettled(f).settled, true);
  writeFileSync(f, bigTs() + '// wip\n');
  assert.deepEqual(checkSettled(f), { settled: false, reason: 'uncommitted changes' });
});

test('settled: on a feature branch, only files identical to the default branch', () => {
  const { dir, git } = repo();
  const same = join(dir, 'same.ts');
  const changed = join(dir, 'changed.ts');
  writeFileSync(same, bigTs());
  writeFileSync(changed, bigTs());
  git('add', '.');
  git('commit', '-qm', 'init');
  git('checkout', '-qb', 'feature');
  writeFileSync(changed, bigTs() + '// new\n');
  writeFileSync(join(dir, 'added.ts'), bigTs());
  git('add', '.');
  git('commit', '-qm', 'work');
  assert.deepEqual(checkSettled(same), {
    settled: true,
    blob: (checkSettled(same) as any).blob,
    ref: 'main',
  });
  assert.deepEqual(checkSettled(changed), { settled: false, reason: 'differs from main' });
  assert.deepEqual(checkSettled(join(dir, 'added.ts')), {
    settled: false,
    reason: 'differs from main',
  });
});

test('settled: outside a git repo is active', () => {
  const f = join(tmp('plain'), 'a.ts');
  writeFileSync(f, bigTs());
  assert.deepEqual(checkSettled(f), { settled: false, reason: 'not in a git repo' });
});

// ---------- outlines ----------

test('outline: TypeScript declarations with line ranges', () => {
  const src = [
    "import { x } from './x';", // 1
    "import y from 'y';", // 2
    '', // 3
    '/** Adds. */', // 4
    'export async function add(a: number, b: number): Promise<number> {', // 5
    '  return a + b;', // 6
    '}', // 7
    'export const LIMIT: number = 3;', // 8
    'export const twice = (n: number) => {', // 9
    '  return n * 2;', // 10
    '};', // 11
    'export class Cart<T> extends Base {', // 12
    '  items: T[] = [];', // 13
    '  constructor(private id: string) { super(); }', // 14
    '  total(tax: number): number {', // 15
    '    return 0;', // 16
    '  }', // 17
    '  clear = () => { this.items = []; };', // 18
    '}', // 19
    'export interface Opts { a: string }', // 20
    'export type Id = string | number;', // 21
    'console.log(LIMIT);', // 22
  ].join('\n');
  assert.deepEqual(outlineTs(src, 'a.ts'), [
    { start: 1, end: 2, text: 'imports' },
    { start: 4, end: 7, text: 'export async function add(a: number, b: number): Promise<number>' },
    { start: 8, end: 8, text: 'export const LIMIT: number' },
    { start: 9, end: 11, text: 'export const twice = (n: number) =>' },
    {
      start: 12,
      end: 19,
      text: 'export class Cart<T> extends Base',
      children: [
        { start: 14, end: 14, text: 'constructor(private id: string)' },
        { start: 15, end: 17, text: 'total(tax: number): number' },
        { start: 18, end: 18, text: 'clear = () =>' },
      ],
    },
    { start: 20, end: 20, text: 'export interface Opts' },
    { start: 21, end: 21, text: 'export type Id' },
    { start: 22, end: 22, text: 'top-level code' },
  ]);
});

test('outline: JSX in a .js file parses', () => {
  const items = outlineTs('export function App() {\n  return <div>hi</div>;\n}\n', 'app.js');
  assert.deepEqual(items, [{ start: 1, end: 3, text: 'export function App()' }]);
});

test('outline: Python declarations with line ranges', () => {
  const src = [
    'import os', // 1
    'from a import b', // 2
    'LIMIT = 3', // 3
    '@cache', // 4
    'def add(a: int, b: int = 2) -> int:', // 5
    '    return a + b', // 6
    'class Cart(Base):', // 7
    '    async def total(self, tax):', // 8
    '        return 0', // 9
    "if __name__ == '__main__':", // 10
    '    add(1)', // 11
  ].join('\n');
  assert.deepEqual(outlinePy(src), [
    { start: 1, end: 2, text: 'imports' },
    { start: 3, end: 3, text: 'LIMIT' },
    { start: 4, end: 6, text: '@cache def add(a: int, b: int=2) -> int' },
    {
      start: 7,
      end: 9,
      text: 'class Cart(Base)',
      children: [{ start: 8, end: 9, text: 'async def total(self, tax)' }],
    },
    { start: 10, end: 11, text: 'top-level code' },
  ]);
});

test('outline: rendered text is self-contained and ends with the range instruction', () => {
  const text = render('/r/a.ts', 200, 'main', [{ start: 5, end: 14, text: 'export function f()' }]);
  assert.match(text, /^Vigil outline of \/r\/a\.ts \(200 lines\)\./);
  assert.match(text, /L5-14 {2}export function f\(\)/);
  assert.match(
    text,
    /To see a body, Read this file with offset and limit covering those lines \(for example offset=5, limit=10\)\.$/,
  );
});

// ---------- the hook, end to end ----------

test('hook: outline for settled files, full delivery for everything else', () => {
  const { dir, git } = repo();
  const home = tmp('home');
  const big = join(dir, 'big.ts');
  const small = join(dir, 'small.ts');
  const py = join(dir, 'mod.py');
  writeFileSync(big, bigTs());
  writeFileSync(small, bigTs(5));
  writeFileSync(
    py,
    Array.from(
      { length: 30 },
      (_, i) => `def f${i}(x):\n${`    x = x + ${i}\n`.repeat(6)}    return x\n`,
    ).join(''),
  );
  writeFileSync(join(dir, 'notes.md'), 'x\n'.repeat(300));
  git('add', '.');
  git('commit', '-qm', 'init');

  // whole-file read of a settled file: outline
  const out = hook(home, read(dir, big));
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /L11-20 {2}export function fn1\(a: number\): number/);
  assert.match(hook(home, read(dir, py)).permissionDecisionReason, /L9-16 {2}def f1\(x\)/);
  // a relative path resolves against cwd
  assert.equal(hook(home, read(dir, 'big.ts')).permissionDecision, 'deny');

  // pass through: range read, small file, unsupported type, file outside cwd
  assert.equal(hook(home, read(dir, big, { offset: 11, limit: 10 })), null);
  assert.equal(hook(home, read(dir, small)), null);
  assert.equal(hook(home, read(dir, join(dir, 'notes.md'))), null);
  mkdirSync(join(dir, 'sub'));
  assert.equal(hook(home, read(join(dir, 'sub'), big)), null);

  // uncommitted change: active
  writeFileSync(py, readFileSync(py, 'utf8') + '# wip\n');
  assert.equal(hook(home, read(dir, py)), null);

  // edited in this session: active from then on, even once committed
  hook(home, {
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    cwd: dir,
    tool_input: { file_path: big },
  });
  assert.equal(hook(home, read(dir, big)), null);
  assert.equal(hook(home, { ...read(dir, big), session_id: 's2' }).permissionDecision, 'deny');

  // ledger: outlines and the follow-up range read are recorded; outline cached per file version
  const ledger = readFileSync(join(home, 'ledger.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.deepEqual(
    ledger.map((e) => e.kind),
    ['outline', 'outline', 'outline', 'range', 'outline'],
  );
  assert.equal(ledger[3].chars, bigTs().split('\n').slice(10, 20).join('\n').length + 1);

  const cli = spawnSync('node', [join(import.meta.dirname, '..', 'src', 'cli.ts'), '--json'], {
    encoding: 'utf8',
    env: { ...process.env, VIGIL_MCP_HOME: home },
  });
  const s = JSON.parse(cli.stdout);
  assert.equal(s.outlines, 4);
  assert.equal(s.rangeReads, 1);
  assert.ok(s.tokensKept > 0);
});

test('hook: bad input never blocks a read', () => {
  const r = spawnSync('node', [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

// ---------- cat through the shell ----------

test('cat: only commands that do nothing but print files are recognised', () => {
  assert.deepEqual(parseCat('cat a.ts'), { dir: null, files: ['a.ts'] });
  assert.deepEqual(parseCat('cat a.ts "b c.ts"'), { dir: null, files: ['a.ts', 'b c.ts'] });
  assert.deepEqual(parseCat('cd app && cat a.ts; echo ---; cat b.ts'), {
    dir: 'app',
    files: ['a.ts', 'b.ts'],
  });
  for (const c of [
    'cat a.ts | head',
    'cat a.ts > b.ts',
    'cat > a.ts',
    'cat <<EOF',
    'cat -n a.ts',
    'cat *.ts',
    'cat $F',
    'cat ~/a.ts',
    'cat a.ts & ',
    'cat a.ts; rm b.ts',
    'npm test && cat a.ts',
    'cat a.ts\ncat b.ts',
    'FOO=1 cat a.ts',
    'echo hi',
    'cat',
    'cat a.ts; cd x',
    'cat $(ls)',
    'cat a".ts"',
  ])
    assert.equal(parseCat(c), null, c);
  assert.deepEqual(
    parseSedRanges('sed -n \'5,14p\' a.ts; echo; sed -n 20,30p "b c.ts" && sed -i s/a/b/ d.ts'),
    [
      { from: 5, to: 14, file: 'a.ts' },
      { from: 20, to: 30, file: 'b c.ts' },
    ],
  );
});

test('hook: cat of a settled file gets an outline, and asking again gets the file', () => {
  const { dir, git } = repo();
  const home = tmp('home');
  writeFileSync(join(dir, 'big.ts'), bigTs(40));
  writeFileSync(join(dir, 'small.ts'), bigTs(2));
  writeFileSync(join(dir, 'notes.md'), 'x\n'.repeat(300));
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'sub', 'deep.ts'), bigTs(40));
  git('add', '.');
  git('commit', '-qm', 'init');
  const sh = (command: string, extra = {}) =>
    hook(home, {
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      cwd: dir,
      tool_input: { command },
      ...extra,
    });

  // pass through: not a plain cat, small file, unsupported type, missing file
  assert.equal(sh('cat big.ts | head -5'), null);
  assert.equal(sh('cat small.ts'), null);
  assert.equal(sh('cat notes.md'), null);
  assert.equal(sh('cat big.ts nope.ts'), null);
  assert.equal(sh('npm test'), null);

  // one settled file: outline, with the shell way to get a body
  const one = sh('cat big.ts');
  assert.equal(one.permissionDecision, 'deny');
  assert.match(
    one.permissionDecisionReason,
    /^Vigil answered this cat command; the command itself was not run\./,
  );
  assert.match(one.permissionDecisionReason, /L11-20 {2}export function fn1\(a: number\): number/);
  assert.match(one.permissionDecisionReason, /sed -n '1,10p' .*big\.ts'\)\.$/);

  // a line-range follow-up and a second cat both pass, and both are counted
  assert.equal(sh("sed -n '11,20p' big.ts"), null);
  assert.equal(sh('cat big.ts'), null);

  // several files: settled ones outlined, the rest in full, in order; `cd` is honoured
  const many = sh('cd sub && cat deep.ts; echo ---; cat ../small.ts', { session_id: 's2' });
  assert.match(
    many.permissionDecisionReason,
    /Vigil outline of .*deep\.ts \(400 lines\)[\s\S]*Full text of .*small\.ts:\nexport function fn0/,
  );
  assert.ok(many.permissionDecisionReason.endsWith(bigTs(2)));

  // uncommitted change: active, so cat runs as normal
  writeFileSync(join(dir, 'big.ts'), bigTs() + '// wip\n');
  assert.equal(sh('cat big.ts', { session_id: 's3' }), null);

  const ledger = readFileSync(join(home, 'ledger.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.deepEqual(
    ledger.map((e) => e.kind),
    ['outline', 'range', 'range', 'outline'],
  );
  assert.equal(ledger[1].chars, bigTs(40).split('\n').slice(10, 20).join('\n').length + 1);
  assert.equal(ledger[2].chars, bigTs(40).length);
});

test('hook: a broken shell command input never blocks the command', () => {
  const r = spawnSync('node', [HOOK], {
    input: JSON.stringify({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      cwd: '/nonexistent-dir',
      tool_input: { command: 'cat a.ts' },
    }),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

// ---------- the cap on large command output ----------

const numbered = (n: number) =>
  Array.from({ length: n }, (_, i) => `line ${i + 1} of the output, with some padding text`).join(
    '\n',
  ) + '\n';

test('cap: small output untouched, large output cut to start and end with exact line numbers', () => {
  assert.equal(planCut('x'.repeat(CAP_TRIGGER)), null);
  const raw = numbered(1000);
  const cut = planCut(raw)!;
  assert.ok(cut.head.startsWith('line 1 of') && cut.head.endsWith('\n'));
  assert.ok(cut.tail.endsWith('line 1000 of the output, with some padding text\n'));
  const { from, to, total } = cut.lines!;
  assert.equal(total, 1000);
  assert.equal(
    cut.head,
    raw
      .split('\n')
      .slice(0, from - 1)
      .join('\n') + '\n',
  );
  assert.equal(cut.tail, raw.split('\n').slice(to).join('\n'));
  assert.equal(cut.head.length + cut.omitted + cut.tail.length, raw.length);
  const text = renderCut(cut, '/h/outputs/s/1.txt');
  assert.match(text, new RegExp(`\\[Vigil: lines ${from}-${to} of 1000 are not shown here`));
  assert.match(text, new RegExp(`sed -n '${from},${from + 99}p' '/h/outputs/s/1.txt'`));
  assert.ok(text.length < 4900);

  // one enormous line: cut by characters
  const blob = planCut('{' + '"k":1,'.repeat(5000) + '}')!;
  assert.equal(blob.lines, null);
  assert.match(
    renderCut(blob, '/p'),
    /characters in the middle are not shown here.*tail -c \+3001 '\/p' \| head -c 4000/,
  );

  assert.equal(isRangeRead("sed -n '10,400p' a.ts"), true);
  assert.equal(isRangeRead("sed -n '1,9p' a.ts; echo ---; sed -n 20,30p b.ts"), true);
  assert.equal(isRangeRead('cat a.ts'), false);
  assert.equal(isRangeRead("sed -n '1,9p' a.ts | grep x"), false);
});

test('hook: large command output is cut, saved in full, and reading it back is counted', () => {
  const home = tmp('home');
  const post = (command: string, stdout: string, stderr = '') =>
    hook(home, {
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      cwd: home,
      tool_input: { command },
      tool_response: { stdout, stderr, interrupted: false },
    });
  const big = numbered(1000);

  // small output, an explicit opt-out, and line ranges the agent chose: untouched
  assert.equal(post('ls', 'a\nb\n'), null);
  assert.equal(post('VIGIL_RAW=1 cat big.log', big), null);
  assert.equal(post("sed -n '1,1000p' big.log", big), null);
  // output Claude Code has already saved to a file itself: untouched and not counted
  assert.equal(
    hook(home, {
      hook_event_name: 'PostToolUse',
      tool_name: 'Bash',
      cwd: home,
      tool_input: { command: 'cat huge.log' },
      tool_response: {
        stdout: big,
        stderr: '',
        persistedOutputPath: '/x/out.txt',
        persistedOutputSize: 99999,
      },
    }),
    null,
  );

  const out = post('generate-report | sort', big).updatedToolOutput;
  assert.equal(out.interrupted, false);
  assert.equal(out.stderr, '');
  assert.ok(out.stdout.length < 5500);
  const saved = /p' '([^']+\.txt)'/.exec(out.stdout)![1];
  assert.equal(readFileSync(saved, 'utf8'), big, 'the full output is on disk');
  assert.ok(saved.startsWith(join(home, 'outputs')));

  // reading the saved copy back is never cut again
  assert.equal(post(`sed -n '50,900p' '${saved}'`, big), null);
  assert.equal(post(`grep -n line ${saved}`, big), null);
  assert.equal(hook(home, read(home, saved, { offset: 1, limit: 10 })), null);
  assert.equal(readdirSync(join(home, 'outputs')).length, 1);

  // a noisy command keeps its errors first, then the cap applies to what is left
  const build =
    Array.from({ length: 400 }, (_, i) =>
      i === 200 ? 'ERROR: the one thing that matters' : `compiled module ${i} ok`,
    ).join('\n') + '\n';
  assert.match(
    post('npm run build', build).updatedToolOutput.stdout,
    /ERROR: the one thing that matters/,
  );

  const ledger = readFileSync(join(home, 'ledger.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  assert.deepEqual(
    ledger.map((e) => e.kind),
    ['trim', 'refetch', 'refetch', 'refetch', 'trim'],
  );
  assert.equal(ledger[0].raw, big.length);
  assert.equal(ledger[0].delivered, out.stdout.length);
  assert.equal(ledger[1].chars, big.length);
});

// ---------- the number ----------

test('number: net of follow-up reads, last 7 days only', () => {
  const now = Date.parse('2026-11-24T12:00:00Z');
  const s = summarize(
    [
      {
        t: '2026-11-24T10:00:00Z',
        session: 'a',
        kind: 'outline',
        file: '/f',
        full: 8000,
        delivered: 800,
      },
      { t: '2026-11-24T10:01:00Z', session: 'a', kind: 'range', file: '/f', chars: 400 },
      {
        t: '2026-11-24T10:02:00Z',
        session: 'a',
        kind: 'outline',
        file: '/g',
        full: 4000,
        delivered: 400,
      },
      {
        t: '2026-11-01T10:00:00Z',
        session: 'old',
        kind: 'outline',
        file: '/f',
        full: 99999,
        delivered: 1,
      },
    ],
    now,
  );
  assert.deepEqual(s, {
    tokensKept: (7200 - 400 + 3600) / 4,
    outlines: 2,
    rangeReads: 1,
    trims: 0,
    refetches: 0,
    followUpRate: 0.5,
  });
});

test('outline: broken TypeScript and Python pass through without partial outlines', () => {
  assert.deepEqual(
    outlineTs('export function broken( {\n' + 'bad syntax !!!\n'.repeat(160), 'broken.ts'),
    [],
  );
  const { dir, git } = repo(),
    home = tmp('bad-parse');
  const file = join(dir, 'bad.py');
  writeFileSync(file, 'def broken(:\n' + '    pass\n'.repeat(160));
  git('add', '.');
  git('commit', '-qm', 'bad fixture');
  assert.equal(hook(home, read(dir, file)), null);
});
test('hook: monorepo nested package and spaces in paths remain supported', () => {
  const { dir, git } = repo(),
    home = tmp('monorepo');
  const nested = join(dir, 'packages', 'space name');
  mkdirSync(nested, { recursive: true });
  const file = join(nested, 'module.ts');
  writeFileSync(file, bigTs(40));
  git('add', '.');
  git('commit', '-qm', 'fixture');
  assert.equal(hook(home, read(nested, file)).permissionDecision, 'deny');
  assert.equal(hook(home, read(nested, file, { offset: 1, limit: 10 })), null);
});
