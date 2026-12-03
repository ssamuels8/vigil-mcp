// Hook entry point. PreToolUse on Read, and on Bash commands that only `cat` files: settled files
// get an outline. PostToolUse on edits: the file is marked active for the rest of the session.
// PostToolUse on Bash: large output is cut to its start and end, with the full text saved to a file.
// Rule one: never break a read. Any error here exits quietly and the read runs as normal.
import { spawn } from 'node:child_process';
import { isDue, readState, settingsPath, takeNotice, writeState } from './autocompact.ts';
import { coldMessage } from './cold.ts';
import { rememberOutputIntent, preserveRequestedOutput } from './intent.ts';
import { config } from './config.ts';
import { contextMessage, displayMessage } from './context.ts';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { planCut, preserveFullOutput, renderCut } from './cap.ts';
import { isRangeRead, parseCat, parseSedRanges } from './cat.ts';
import { checkSettled } from './git.ts';
import { buildOutline, OUTLINER_VERSION, render, SUPPORTED } from './outline/index.ts';
import {
  cachedOutline,
  cacheOutline,
  outputsDir,
  readSession,
  record,
  saveOutput,
  writeSession,
  type Session,
} from './store.ts';
import { shouldTrim, trim } from './trim.ts';

/** Files at or below this many lines are always delivered in full. To be tuned in testing. */
export const MIN_LINES = 150;
/** Claude Code's Read delivers at most this many lines when no range is given. */
const READ_CAP = 2000;
/** An outline bigger than this share of the file is not worth the extra call. */
const MAX_OUTLINE_SHARE = 0.5;

/** Claude Code cuts shell output at about this many characters. */
const BASH_CAP = 30_000;
/** A `cat` of several files is answered only when the files delivered in full fit in this. */
const MAX_PASS_CHARS = 20_000;

const chars = (ls: string[]) => ls.reduce((n, l) => n + l.length + 1, 0);
const inside = (root: string, file: string) => {
  const rel = relative(root, file);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

const started = Date.now();

/** What a compaction should keep, so shorter sessions do not cost the work its footing. */
const COMPACT_GUIDE = [
  'When summarising, keep what is needed to carry on without re-reading:',
  '- the goal and what done looks like;',
  '- decisions made and the reason for each, and approaches already ruled out;',
  '- every file changed or relied on, with paths and line ranges;',
  '- the exact commands run to check the work, and what each one showed;',
  '- what is unfinished, what comes next, and what has not been verified.',
  'Leave out raw tool output, file dumps and anything already superseded.',
].join('\n');

/**
 * At a session's start: hand back a message still owed, and once a day start the calculation in a
 * separate process so the session never waits on it. Null in private test folders.
 */
function autoCompact(): string | null {
  if (!settingsPath()) return null;
  const state = readState();
  if (isDue(state)) {
    // Stamp first, so sessions opened together start one calculation, not several.
    writeState({ ...state, checkedAt: Date.now() });
    const cli = import.meta.filename.replace(/hook\.(ts|js)$/, 'cli.$1');
    spawn(process.execPath, [cli, 'auto', '--background'], {
      detached: true,
      stdio: 'ignore',
    }).unref();
  }
  return takeNotice();
}
const emit = (text: string) => {
  if (Date.now() - started < 1800) process.stdout.write(text);
};
async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const b = Buffer.from(chunk);
    size += b.length;
    if (size > 2 * 1024 * 1024) return;
    chunks.push(b);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  if (process.env.VIGIL_MCP_DISABLED === '1') return;
  if (
    ![
      'SessionStart',
      'Stop',
      'PreToolUse',
      'PostToolUse',
      'UserPromptSubmit',
      'PreCompact',
    ].includes(input.hook_event_name)
  )
    return;
  const c = config();
  if (!c.enabled) return;
  if (input.hook_event_name === 'UserPromptSubmit') {
    if (c.cap && typeof input.session_id === 'string' && typeof input.prompt === 'string')
      rememberOutputIntent(input.session_id, input.prompt);
    const message = coldMessage(input, c);
    if (message) emit(JSON.stringify(displayMessage(message)));
    return;
  }

  if (input.hook_event_name === 'PreCompact') {
    // Plain text on stdout becomes the summary instructions. The person's own `/compact <text>` wins.
    const own = typeof input.custom_instructions === 'string' && input.custom_instructions.trim();
    if (c.compactGuide && !own) emit(COMPACT_GUIDE);
    return;
  }
  if (input.hook_event_name === 'SessionStart' || input.hook_event_name === 'Stop') {
    const managed = input.hook_event_name === 'SessionStart' && c.auto && !input.agent_id;
    const message = (managed ? autoCompact() : null) ?? contextMessage(input, c);
    if (message) emit(JSON.stringify(displayMessage(message)));
    return;
  }
  if (input.hook_event_name === 'PostToolUse' && input.tool_name === 'Bash' && !c.cap) return;
  if (input.hook_event_name !== 'PostToolUse' && !c.outlines && !c.cap) return;
  const ti = input.tool_input ?? {};
  const session: string = input.session_id ?? 'unknown';
  const now = new Date().toISOString();

  // Mechanism B: after a command has run, cut large output down to its start and end. The full
  // text is saved to a file the agent can read from. The command and its exit code are never touched.
  if (input.hook_event_name === 'PostToolUse' && input.tool_name === 'Bash') {
    if (preserveRequestedOutput(session)) return;
    const res = input.tool_response;
    if (typeof ti.command !== 'string' || !res || typeof res.stdout !== 'string' || res.isImage)
      return;
    // Output over Claude Code's own limit is already saved to a file and shown as a short preview
    // by Claude Code itself. A replacement is ignored there, so leave it alone and count nothing.
    if (
      res.persistedOutputPath ||
      res.interrupted ||
      res.is_error ||
      (typeof res.exitCode === 'number' && res.exitCode !== 0)
    )
      return;
    const hasErr = typeof res.stderr === 'string';
    const raw = res.stdout.length + (hasErr ? res.stderr.length : 0);
    // Reading back a saved output is never cut again, and comes off the saving.
    if (ti.command.includes(outputsDir()) || ti.command.includes('/.vigil-mcp/outputs/')) {
      record({ t: now, session, kind: 'refetch', chars: raw });
      return;
    }
    // Left alone: an explicit opt-out, and line ranges the agent chose itself.
    if (
      /(^|\s)VIGIL_RAW=/.test(ti.command) ||
      isRangeRead(ti.command) ||
      preserveFullOutput(ti.command)
    )
      return;
    const noisy = shouldTrim(ti.command); // installs, builds, tests: keep errors and warnings first
    const shrink = (text: string) => {
      const kept = noisy ? trim(text).text : text;
      if (kept !== text)
        return `${kept}\n[Vigil: full output saved at ${saveOutput(session, text)}]`;
      if (noisy) return text; // Never cap error-rich build/test output.
      const cut = planCut(kept);
      return cut ? renderCut(cut, saveOutput(session, text)) : kept;
    };
    const out = shrink(res.stdout);
    const err = hasErr ? shrink(res.stderr) : '';
    if (out.length + err.length >= raw) return;
    record({ t: now, session, kind: 'trim', raw, delivered: out.length + err.length });
    emit(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          updatedToolOutput: { ...res, stdout: out, ...(hasErr ? { stderr: err } : {}) },
        },
      }),
    );
    return;
  }

  // Failed commands are out of reach: Claude Code gives hooks their output already cut, and it
  // cannot be replaced. They are delivered exactly as Claude Code delivers them.

  if (
    !c.outlines &&
    !(c.cap && input.hook_event_name === 'PreToolUse' && input.tool_name === 'Read')
  )
    return;
  const cwd = realpathSync(input.cwd ?? process.cwd());
  if (input.hook_event_name === 'PreToolUse' && input.tool_name === 'Bash') {
    if (typeof ti.command === 'string') await shell(ti.command, cwd, session, now);
    return;
  }
  if (typeof ti.file_path !== 'string') return;

  let file: string;
  try {
    file = realpathSync(resolve(cwd, ti.file_path));
  } catch {
    return; // missing file: let the tool report it
  }

  if (input.hook_event_name === 'PostToolUse') {
    const s = readSession(session);
    if (!s.edited.includes(file)) {
      s.edited.push(file);
      writeSession(session, s);
    }
    return;
  }
  if (input.hook_event_name !== 'PreToolUse' || input.tool_name !== 'Read') return;

  // Reading back a saved command output with the Read tool: always allowed, and comes off the saving.
  if (file.includes('/outputs/') && inside(realOr(outputsDir()), file)) {
    const all = readFileSync(file, 'utf8').split('\n');
    const from = Math.max(0, Number(ti.offset ?? 1) - 1);
    record({
      t: now,
      session,
      kind: 'refetch',
      chars: chars(all.slice(from, from + Number(ti.limit ?? READ_CAP))),
    });
    return;
  }

  if (!c.outlines) return;
  const state = readSession(session);

  // The escape hatch: a read that names a range always passes. Count it against the saving.
  if (ti.offset != null || ti.limit != null || ti.pages != null) {
    if (state.outlined[file]) {
      const all = readFileSync(file, 'utf8').split('\n');
      const from = Math.max(0, Number(ti.offset ?? 1) - 1);
      const body = all.slice(from, from + Number(ti.limit ?? READ_CAP));
      record({ t: now, session, kind: 'range', file, chars: chars(body) });
    }
    return;
  }

  if (statSync(file).size > 2 * 1024 * 1024) return;
  const o = await outlineFor(file, readFileSync(file, 'utf8'), cwd, state, 'read');
  if (!o) return;

  state.outlined[file] = o.blob;
  writeSession(session, state);
  record({ t: now, session, kind: 'outline', file, full: o.full, delivered: o.text.length });
  deny(o.text);
}

function deny(reason: string): void {
  emit(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    }),
  );
}

/** The outline for a file, or null when the file should be delivered in full. */
async function outlineFor(
  file: string,
  source: string,
  cwd: string,
  state: Session,
  via: 'read' | 'cat',
) {
  if (!SUPPORTED.test(file) || !inside(cwd, file) || state.edited.includes(file)) return null;

  const all = source.split('\n');
  if (all[all.length - 1] === '') all.pop();
  if (all.length <= MIN_LINES) return null;

  const verdict = checkSettled(file);
  if (!verdict.settled) return null;

  let items = cachedOutline(verdict.blob, OUTLINER_VERSION);
  if (!items) {
    items = await buildOutline(file, source);
    cacheOutline(verdict.blob, OUTLINER_VERSION, items);
  }
  const text = render(file, all.length, verdict.ref, items, via);
  const full = chars(all.slice(0, READ_CAP));
  if (items.length === 0 || text.length > full * MAX_OUTLINE_SHARE) return null;
  return { text, full, blob: verdict.blob };
}

/**
 * A shell command that only prints files (`cat a.ts b.ts`). Settled files are answered with an
 * outline, the rest with their full text, and the command itself is not run. Asking for the same
 * file a second time always gets the real thing.
 */
async function shell(command: string, cwd: string, session: string, now: string): Promise<void> {
  const state = readSession(session);
  const real = (base: string, f: string) => {
    try {
      return realpathSync(resolve(base, f));
    } catch {
      return null;
    }
  };

  // Follow-up reads of an outlined file by line range come off the saving.
  for (const r of parseSedRanges(command)) {
    const file = real(cwd, r.file);
    if (!file || !state.outlined[file]) continue;
    const body = readFileSync(file, 'utf8')
      .split('\n')
      .slice(Math.max(0, r.from - 1), r.to);
    record({ t: now, session, kind: 'range', file, chars: chars(body) });
  }

  const plan = parseCat(command);
  if (!plan) return;
  const base = plan.dir ? resolve(cwd, plan.dir) : cwd;

  const parts: { file: string; source: string; outline: Awaited<ReturnType<typeof outlineFor>> }[] =
    [];
  for (const f of plan.files) {
    const file = real(base, f);
    if (!file || !statSync(file).isFile() || statSync(file).size > 2 * 1024 * 1024) return; // missing file or a folder: let cat report it
    const source = readFileSync(file, 'utf8');
    if (source.includes('\0')) return; // binary
    const again = state.outlined[file] !== undefined;
    parts.push({
      file,
      source,
      outline: again ? null : await outlineFor(file, source, cwd, state, 'cat'),
    });
    // Asked for again after an outline: the agent wants the whole file. Count it against the saving.
    if (again)
      record({ t: now, session, kind: 'range', file, chars: Math.min(source.length, BASH_CAP) });
  }
  if (!parts.some((p) => p.outline)) return;
  if (parts.reduce((n, p) => n + (p.outline ? 0 : p.source.length), 0) > MAX_PASS_CHARS) return;

  const blocks = parts.map((p) => {
    if (p.outline) {
      state.outlined[p.file] = p.outline.blob;
      record({
        t: now,
        session,
        kind: 'outline',
        file: p.file,
        full: Math.min(p.source.length, BASH_CAP),
        delivered: p.outline.text.length,
      });
      return p.outline.text;
    }
    return `Full text of ${p.file}:\n${p.source}`;
  });
  writeSession(session, state);
  deny(
    `Vigil answered this cat command; the command itself was not run.\n\n${blocks.join('\n\n')}`,
  );
}

const deadline = setTimeout(() => process.exit(0), 1800);
main()
  .catch(() => {
    /* Fail open, including debug mode: never print input or errors. */
  })
  .finally(() => {
    clearTimeout(deadline);
    process.stdin.destroy();
  });
