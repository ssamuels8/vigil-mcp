# How Vigil works

Vigil starts a short-lived Node process for registered hook events. It reads JSON
on stdin, applies its own local settings, and either returns a small JSON result or
exits silently. There are no network requests and no automatic model calls.

Default hooks are silent: no startup marker, no context message and no tool replacement.
All slash commands are manual-only (`disable-model-invocation: true`). Loading Vigil
still has fixed metadata overhead; an earlier ablation measured 164 input tokens.
Zero added hook context does not mean a free plugin installation.

Optional welcome/meter/cold notices use synchronous `terminalSequence` only. Current
[hook documentation](https://code.claude.com/docs/en/hooks) says print/SDK mode ignores
this field; host/version rendering is still unverified. Unsupported hosts get silence.
No notice uses `additionalContext`, an async message, a blocking decision or a hold.
Stop notices use 200k/400k markers once per session, including after compaction, and
request keys prevent duplicate delivery. A pre-turn cold notice suppresses that turn's
Stop notice. Subagent-scoped events produce no user notice.

`tail.ts` reads at most the final 64 KiB, discards a partial initial record, ignores
sidechains and invalidates pre-compaction usage. Unknown/truncated formats return
unknown. The optional cold warning uses a recent saved aggregate threshold from
`levers --save`; that threshold needs supported write/read transition samples, not
a hard-coded cache lifetime. Gaps include tool/model time. A warning says “if cold”
and the turn proceeds; its 12.5x comparison applies to cache input, not the whole turn.
The configured status line displays current context, idle time and possible cold.

`kept` scans historical JSONL files read-only. Distinct assistant message IDs count
model requests; split counters are merged using their maximum. Input context is
input + cache-write + cache-read tokens. The report uses rolling seven-day windows
and API-like weights (1, 1.25, 0.1, 5). It is not a subscription meter or a causal
saving estimate. It shows first-request measurements, use at 200k+, and cold rewrite
shares beside the prior week. Missing dated measurements remain unknown. `first` ranks
exposed use and prints two lines; it neither runs an action nor predicts a saving.
A compaction boundary is an observation, not an experiment.

`audit` reads personal/project/plugin agent and skill metadata, instruction sizes,
current memory-index size, plugin configuration and MCP server names. History contributes
matched agent/skill/MCP counts and last-use ages only. Names and descriptions use
characters / 4 (agent overhead zero after constrained calibration; skills four tokens).
Bodies do not count as listings. The agent scale is 15,663 / 19,268, fitted to one
applied plan that also removed ten skills; zero in-sample error is not validation.
`--measurements FILE` supplies measured component deltas; these overlap listings and
must not be added to them. Unknown individual MCP costs stay unknown. All skill names
remain while descriptions can be dropped under the listing budget. An explicit budget
produces a bounded estimate; otherwise the report shows a range, not a loaded total.
See [skills](https://code.claude.com/docs/en/skills),
[settings reference](https://code.claude.com/docs/en/settings-reference), and
[environment variables](https://code.claude.com/docs/en/env-vars).

`audit --plan` prepares private scripts and a manifest. Only unused, unambiguous user
definitions are eligible by default; `--include-project` explicitly adds project files.
Unknown launches or incomplete history block the affected moves. Scripts verify all
contents and destinations before moving files into sibling archives. Used definitions,
symlinks, synced skills and changed destinations are protected. Backup agents remain
visible in the after-move preview; `--include-copies` includes eligible agent copies.
Undo restores unchanged files. No command runs a plan for you.

`review-commands.txt` lists plugin disable commands and MCP toggles for manual review.
[Plugin scopes](https://code.claude.com/docs/en/plugins/install) allow disabling a user
plugin then enabling it with `--scope local` in a project that needs it. `/mcp` offers a
[per-project server toggle](https://code.claude.com/docs/en/mcp); no direct disable CLI
is invented. Last use is unknown when logs cannot attribute it. `doctor --results`
compares measurements; `--save-baseline` records dates and warns when context exceeds
the lowest saved baseline by more than 1% or 128 tokens, whichever is larger.

`handoff` accepts an explicit note from the current conversation. It validates
fields and a 3,000-character limit for stored and pasted forms, writes a private file under Vigil's home, and returns a restart
instruction containing the note text, not a required outside-project read. Decisions
include reasons; files include ranges; verification retains exact commands and outcomes.
Ruled-out approaches and unverified work stay explicit. It never mines historical message text or writes a project note.
Example local invocation, without a model:

```bash
node "/path/to/vigil-mcp/dist/cli.js" handoff <<'VIGIL_NOTE'
{"goal":"Finish the parser fix","decisions":["Keep the API"],"files":["src/parser.ts"],"next":["Run integration tests"],"unverified":["Linux"]}
VIGIL_NOTE
```

Optional outlines use Git to identify settled code and local syntax parsers to
extract declarations and line ranges. Parser errors and ambiguous shell syntax pass
through. The PreToolUse API cannot supply a normal replacement Read result: outlines
are refusals with text, which can add turns or confuse the agent. This stays opt-in.

Optional output capping uses successful Bash post-results. Deliberate full-content
inspection, a user question plainly about output, and persisted results bypass it.
UserPromptSubmit records only a per-session boolean for that intent, never the prompt. It saves the complete output before
returning a smaller one; follow-up reads reduce the character estimate. The estimate
cannot account for the full cost of extra turns, which is why it is not called savings.

Files are created as 0600, directories as 0700. JSON updates use rename; marker
creation is exclusive. Symlink write destinations are refused. Historical logs and
Claude settings are never written by the plugin. Old untouched files keep their old
permissions until written again; doctor checks only the current ledger. Best-effort
output retention is not a timed deletion service.

Hook stdin is capped at 2 MiB and has a 1.8-second watchdog. Any malformed input,
configuration error, parser error, storage failure, or late result returns nothing.
Synchronous subprocess timeouts can delay exit, so the registered Claude hook timeout
is the final outer bound. No error path returns a refusal or exit code 2.

The 50 MB benchmark checks every registered default hook and opt-in metering/cold notices, including
process startup, with a <100 ms median gate. It does not bound optional parsers or
external subprocesses. Storage-full and unsupported-runtime fixtures simulate failure;
live platform coverage is listed separately in [the behavior contract](behaviour.md).

Development gate: pinned formatter, source tests/benchmark, typecheck, then bundle tests. `dist/` is committed
and may be used by real sessions. Versioned old chunks remain so a running process
can still finish an earlier dynamic import during a rebuild.
