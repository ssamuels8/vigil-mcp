# Vigil for Claude Code

Install it and it does one thing by itself: it works out, from your own past sessions, the size at
which your sessions should compact, and sets Claude Code's auto-compact window to that. Nothing else
to run or configure.

Why that one thing. In the owner's history, re-reading the conversation so far is about three
quarters of all use, and most of it happens in sessions that have grown past 200k tokens. Claude
Code compacts a large-context session by itself only near 400k.

## What is measured, and what is modelled

**Measured, live (3 Dec 2026).** One long session was built three times to about 100k to 115k of
context. From that exact point the same remaining work was run three ways. Every run passed the
project's tests.

| Round | Continue | `/compact` first | Fresh start from a pasted note |
| ----- | -------- | ---------------- | ------------------------------ |
| 1     | $0.603   | $0.475 (−21%)    | $0.513 (−15%)                  |
| 2     | $1.637   | $0.440 (−73%)    | $0.429 (−74%)                  |
| 3     | $1.076   | $0.615 (−43%)    | $0.741 (−31%)                  |

Three rounds, one repository, one model, non-interactive. The spread is wide.

**Measured, live.** Moving 287 unused personal agents and ten skills aside cut the context loaded
before the first word from 57,540 to 41,877 tokens (27% less). `/vigil:audit` finds these and
prepares reversible scripts; it never moves anything itself.

**Modelled, not measured.** Replaying the owner's 137 past sessions with today's start-up size, as
if they had compacted at each size, and comparing with Claude Code's default of about 400k: 8% less
weighted use at 300k, 14% at 250k, 18% at 200k, 22% at 150k, 22% at 125k and 18% at 100k. Going
lower stops paying because each compaction has a cost and the session comes back at its start-up
size plus about 13k (seen in 61 real compactions). The model picks 150k for that history. The
model assumes work carries on the same after a compaction; where an agent has to re-read what the
summary dropped, the real figure is lower. Weights are API-like (input 1, cache write 1.25, cache
read 0.1, output 5); how a subscription limit weighs tokens is not public.

**Not measured at all:** the effect on a real subscription limit, interactive and desktop sessions,
and other people's usage.

## What it does automatically

- **Sets one Claude Code setting.** At most once a day, in a separate process that no session waits
  on, it reads your local session logs (numbers only), picks a window between 100k and 400k, and
  writes `autoCompactWindow` in `~/.claude/settings.json`. With too little history it uses 150k.
  Claude Code compacts 20k below the number (measured).
  It never picks a window so small that compaction would loop.
- **Leaves your own choice alone.** If you set `autoCompactWindow` yourself, or set
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, it changes nothing. It edits no other key. A settings file that
  is not plain JSON is left untouched.
- **Says so once.** One terminal line names the value it set, what was there before, and how to undo.
- **Tells a compaction what to keep:** the goal, decisions and their reasons, files with line ranges,
  the commands used to check the work, and what is unfinished. Your own `/compact <instructions>` wins.
- **Points at dead weight, once.** If agents you have never used add 3k tokens or more to every
  turn, one line says so and names `/vigil:audit`. It moves nothing.
- **Undo:** `/vigil:auto off` restores exactly what was there and stops. `/vigil:auto` shows the
  current choice and why.

It makes no network calls and has no telemetry. Everything else it can do (outlines, shortening
command output, cold-session warnings) is off unless you switch it on, because none of those has
been shown to pay.

## Install locally

One line, with Claude Code and Node on your PATH:

```bash
npx github:ssamuels8/vigil-mcp
```

That runs these two commands for you; you can type them instead:

```bash
claude plugin marketplace add ssamuels8/vigil-mcp
claude plugin install vigil@vigil-mcp
```

Or try a single session without installing:

```bash
claude --plugin-dir "/absolute/path/to/vigil-mcp"
```

The repository includes `dist/`; no build is needed for use. Start a new session.
Startup is silent. Optional terminal notices still need the
[manual check](docs/interactive-check.md) on your host/version.

Commands:

- `/vigil:kept`: three weekly comparisons: measured first-request context, weighted
  use past 200k, and cold rewrites. Missing dated measurements stay unknown.
- `/vigil:first`: the largest observed candidate and one next action, in two lines.
- `/vigil:levers`: six aggregate reports; `--save` stores evidence for the cold indicator.
- `/vigil:audit`: personal/project/plugin agent and skill listings, instructions,
  memory indexes, plugins and MCP; estimates, matched use counts and last-use age.
  Top ten by default; `--all` expands it. `--plan` prepares private apply/undo scripts
  for unused user definitions. You review and run them; `--include-project` explicitly
  includes project definitions. `--include-copies` includes eligible backup agents;
  inspect the after-move preview. `--measurements FILE` imports saved ablation deltas.
  Plugins get printed scoped disable commands; MCP gets per-project `/mcp` toggle
  instructions. No use in available history does not mean useless.
- `/vigil:handoff`: goal, decisions and reasons, files with line ranges, exact checks
  and outcomes, ruled-out approaches, next steps and uncertainty. Saves privately and
  prints the note for pasting into a fresh session without an outside-project read.
  Review the note; built-in `/compact` is another option and may be better.
- `/vigil:doctor`: runtime, packaged hooks, installation and private storage checks.
  `--results FILE --save-baseline` compares measured first-request context against
  57,540 by default; `--before-results FILE` selects another baseline. Dated history
  supports weekly comparisons and warns of growth. Confirm active hooks with `/hooks`.

Commands are manual-only. Invoking a slash command uses Claude; the underlying local
CLI is free of model calls: `node "/path/to/vigil-mcp/dist/cli.js" kept` (or `audit`,
`doctor`). `handoff` accepts JSON on stdin; see [how it works](docs/how-it-works.md).

## Settings and disabling

One optional file: `~/.vigil-mcp/config.json`, or `$VIGIL_MCP_HOME/config.json`.
Create it yourself with private permissions. The only Claude setting Vigil edits is `autoCompactWindow`, and only while `auto` is on.
All keys are booleans. Missing keys take these defaults:

```json
{
  "enabled": true,
  "welcome": false,
  "statusline": true,
  "cold": false,
  "meter": true,
  "auto": true,
  "compactGuide": true,
  "outlines": false,
  "cap": false
}
```

| Setting        | Effect                                                                                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`      | Master switch. False silences hooks, CLI and status line.                                                                                                                                                                                            |
| `welcome`      | Opt into a one-time terminal startup explanation.                                                                                                                                                                                                    |
| `statusline`   | Display numbers if you have configured the status-line command.                                                                                                                                                                                      |
| `cold`         | Opt into one terminal warning per large idle session, using saved scan evidence. Never holds a turn.                                                                                                                                                 |
| `meter`        | One terminal-only line when a session first passes 100k, 200k and 400k of context, once each per session, suggesting `/compact`. Silent while the auto-compact window is managed. Adds nothing to the model's context. Set to `false` to switch off. |
| `auto`         | Work out the best auto-compact window from your history and set `autoCompactWindow`. `/vigil:auto off` restores the previous value.                                                                                                                  |
| `compactGuide` | Give each compaction instructions on what to keep, unless you gave your own.                                                                                                                                                                         |
| `outlines`     | Opt into outlines of settled JS/TS/Python files over 150 lines.                                                                                                                                                                                      |
| `cap`          | Opt into shortening large successful Bash output.                                                                                                                                                                                                    |

`VIGIL_MCP_HOME` selects the local data directory. `VIGIL_MCP_DISABLED=1` disables
hooks, CLI and status rendering for a process. `VIGIL_RAW=1` in a Bash command skips output shortening.
Invalid configuration causes silent hook pass-through. Errors never block a tool.
There is no debug mode that prints private errors or inputs.

```bash
claude plugin disable vigil@vigil-mcp
claude plugin uninstall vigil@vigil-mcp
```

Run either command yourself. With `--plugin-dir`, omit that flag to stop loading
Vigil. Uninstall preserves your data. You may delete the Vigil data directory after
reviewing any saved handoffs. Remove a manually added status-line command yourself.

## Optional status line

Add this yourself to Claude settings, merging with existing settings:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/absolute/path/to/vigil-mcp/dist/statusline.js\""
  }
}
```

It shows current input context and cached tokens from Claude's status-line payload.
At 200k it names `/compact` and `/vigil:handoff`. If you saved a measured baseline,
it also shows the context ratio. It adds no model context and never performs either
action. With a recent `levers --save`, it also shows idle time and “cache cold?”
when the observed threshold is crossed. This is a prediction. No payload means “unknown.”

## Experimental mechanisms

Outlines require clean tracked code, identical to the default branch, not edited in
this session, within the working directory. Unknown languages, parse failures,
non-git folders, small files, and explicit line ranges pass through. Python outlines
need Python 3.9+. A second plain `cat` of an outlined file passes through. Outlines
use a PreToolUse refusal; Claude may call this a hook error. They can add turns.

The cap triggers above 6,000 characters, keeps roughly the first 3,000 and last 1,500,
and saves the full output privately. It skips failed/interrupted/image output,
Claude's already-persisted output, explicit ranges, and explicit questions about output as well as deliberate full-content
inspection (`git diff`, `git show`, `cat`, `less`, `more`). Noisy builds/tests preserve
errors and warnings; error-heavy output is never capped. Saved-output rereads count
against the estimate. They can add costly model turns. Neither mechanism is proven
worth its overhead in realistic work, so both remain off.

## Privacy and stored data

All Vigil writes stay under `~/.vigil-mcp` or `VIGIL_MCP_HOME`:

- `config.json`: optional user-written settings.
- `once/`: hashed welcome/meter markers, no transcript text.
- `handoffs/`: explicit notes you requested; retained until you delete them.
- `plans/`: prepared move/undo scripts and manifests; never run automatically.
- `baseline.json`, `baseline-history.json`: measurements you explicitly saved, with dates.
- `analysis.json`: aggregate scan evidence; no messages or historical paths.
- `intent/`, `notices/`: hashed output-inspection booleans and notice coordination.
- `cache/`, `sessions/`, `ledger.jsonl`: opt-in outline metadata, file paths and counts.
- `outputs/`: full opt-in command outputs, possibly sensitive. Old output directories
  are pruned on a best-effort basis during later saves after a week; no exact deletion SLA.

New or updated files are `0600`; storage directories are `0700`. Symlink write
destinations are rejected. Untouched files from older versions are not migrated.
`doctor` creates or opens a private ledger to test writability. Hooks only read their
final 64 KiB of a transcript for opt-in notices and configured status rendering. Explicit usage/audit commands scan
`~/.claude/projects` read-only and report aggregates; they do not print or copy past
messages, prompts, tool inputs or paths. No settings, plugins, or credentials under
`~/.claude` are modified. Audit inventory labels come from configuration, not messages.

## What we do not know

Actual subscription-limit weights, intervention savings, full per-plugin/MCP/memory
attribution, and handoff quality on long real tasks. Transcript files can lag the
current request; the meter shows the last observed input size. Weekly changes include
changes in workload and are not an experiment. The accessible history differs from
the older 380-session dataset. Current docs can describe features absent in 2.1.295.

Tested locally on macOS, Node 24.19.0; older hooks were live-tested on Claude 2.1.292.
Only a partial hook probe ran on 2.1.295. Linux CI is supplied but has not run here;
Windows, interactive sessions, and the desktop app are untested. No compatibility
claim is inferred from documentation alone.

## Develop

```bash
npm ci
npm run format:check
npm test
npm run typecheck
npm run test:dist
```

`dist/` may be live in your Claude sessions. Always pass source tests and typecheck
before `test:dist` rebuilds it. Source tests use Node's native TypeScript support.
The shipped bundle has zero external runtime npm dependencies. Do not publish the
ignored fresh-session experiment outputs without review. Licence: [MIT](LICENSE); bundled TypeScript: [Apache 2.0](THIRD_PARTY_NOTICES.md).
