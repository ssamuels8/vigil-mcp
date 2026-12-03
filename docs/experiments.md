# Reproduce the experiments

These scripts explicitly start paid Claude sessions. The plugin never calls them.
Log in yourself first (`claude`, then `/login`); Vigil never changes authentication.
Read the scripts and choose a budget. A per-prompt `maxBudgetUsd` is a guardrail,
not a subscription quota guarantee. The five-prompt, three-repeat, two-arm task
can make 30 CLI calls. A hard wall timeout also applies to every call.

## Bare versus normal base (six one-prompt calls)

```bash
node scripts/baseline.mjs
```

Alternating three calls per arm, fixed Haiku alias, trivial prompt, no tools requested.
The bare arm uses project-only settings and a strict empty MCP config. The normal
arm loads ordinary settings. Inspect the plugin/MCP counts: flags alone are not
proof of isolation. First-request input includes the prompt, so it is a baseline
proxy. Results go to `results/baseline/results.json`. Exact per-component effects
require additional one-at-a-time ablations. None completed on 1 Dec: no authentication.

## Express sequences (three independent repetitions per arm)

Keep `../express-test` unchanged and install its dependencies yourself if needed.
The setup links its existing node_modules into disposable detached worktrees;
it does not install dependencies, change its branch, or commit in that repository.

```bash
node scripts/paired.mjs --repo ../express-test --tasks scripts/test1/long-session.json --dry-run
node scripts/paired.mjs --repo ../express-test --tasks scripts/test1/long-session.json --repeats 3 --model sonnet --out results/express-sequence
```

Each arm starts from the same commit, advances through five prompts with `--resume`,
and has a private Vigil home. Order alternates each repetition. Both use project-only
settings and an empty MCP configuration; `on` adds Vigil. Defaults do not intervene:
this measures overhead until a proposed intervention is explicitly selected in the
fixture's `vigilConfig`. The check verifies all three header behaviors and runs the
Express suite. Dependency or model failures stop the experiment, retaining partial
results and never reporting a percentage from unmatched pairs.

The report includes raw token types, API cost, request/tool counts, success, per-arm
min/median/max/mean/sample standard deviation, and paired cost changes. Subscription
limit weights are unknown. Record `/usage` separately if testing actual plan limits.
A passing task check must verify behavior, not merely that a report file exists.

## Normal setup versus a selected audit change

Create a local `results/audited-settings.json` yourself, e.g.:

```json
{ "enabledPlugins": { "unneeded-plugin@marketplace": false } }
```

Use real names from `/vigil:audit`; current token attribution is unknown, so this is
an experimental choice, not a proven recommendation. Only disabling named plugins is
accepted by the runner. It passes the delta through `--settings` without writing any
Claude settings. Normal MCP configuration stays in both arms. No plugin-owned server
or skill cost is attributed independently by this comparison.

```bash
node scripts/paired.mjs --repo ../express-test --tasks scripts/test1/long-session.json --arms normal,audited --audited-settings results/audited-settings.json --out results/normal-audited
```

## Continued versus fresh from a handoff

A fixture can set `restartAt` to a prompt index after an explicit `/vigil:handoff`
prompt. Use `--arms continue,fresh`. Each prefix must create exactly one private
handoff file; alternatively name it relative to the run's Vigil home with `handoff`.
The fresh arm begins a new session at that index, with the note plus the same next
prompt. The continue arm resumes. The code records remaining cost separately and
includes prefix and handoff overhead in full cost. Prefixes are independently run,
so this does **not** isolate identical checkpoint states; validate both diffs and
repeat. A shared-checkpoint experiment remains necessary before a causal claim.

## Privacy and interpretation

Only fresh, explicitly authorized test events/diffs are saved under ignored
`results/`; historical scans print aggregates only. Test outputs may contain source
code; do not publish them without review. The harness writes no commits and never
pushes. New sessions are owned by Claude Code and may persist in its usual storage
so resume works; the runner does not edit past logs or settings.

The 1 Dec result is **blocked**, not 0% savings: the Express preflight started zero
experiment sessions. Two earlier hook probes failed before model work with zero
reported tokens and $0. Interactive and desktop paths need the manual checklist.

## Dependency-free Python comparison

A synthetic second project is included; it is not evidence about real Python work.
Its three baseline unit tests pass locally. Prepare a disposable git fixture inside
this workspace, then use the same paired runner:

```bash
python3 -m unittest discover -s scripts/test2/python-project -v
node scripts/test2/prepare.mjs
node scripts/paired.mjs --repo results/python-fixture --tasks scripts/test2/python-sequence.json --out results/python-sequence
```

The four-prompt task adds validated integer discounts and uses a separate behavioral
grader. Three repetitions per arm plan six sessions / up to 24 CLI invocations.
On 1 Dec its preflight started zero model sessions because authentication was unavailable.
`prepare.mjs` refuses to overwrite an existing fixture. It only creates a local test
commit on main under ignored `results/`, never in an external project.

## 0.3.0 checks prepared on 2 Dec (not run by Codex)

Every new live command prints its session count and budget before starting. Omit
`--run` to print the plan only. No script attempts authentication or reads credentials.

1. `node scripts/live-check.mjs listing --run` — **1** tiny Haiku session, $0.25
   prompt cap. An isolated project contains one active agent and one sibling archive;
   verify `activeListed: true`, `archivedListed: false` before using audit plans.
   Sam subsequently verified the sibling archive is not listed; no repeat is required solely for that fact.
2. `node scripts/live-check.mjs handoff-permissions --run` — **2** tiny Haiku sessions,
   $0.25 each. Compare an outside-project note read under ordinary permissions with
   the same note pasted into the prompt. No permission override is supplied.

Audit plans are prepared by `node dist/cli.js audit --plan` (zero model sessions).
Review and run the printed apply script yourself; the paired undo script restores
unchanged files. Only user-level unused agent/skill definitions are candidates;
`--include-project` explicitly includes project definitions. Unclassified launches,
unreadable history, duplicate names and changed files prevent unsafe moves.
No script executes the plan as part of the audit. Archive folders are siblings of
agents/skills, not children (agent discovery is recursive). Empty archive directories
remain after undo. Plugins, MCP configurations, instructions and memory are never moved.

After a baseline run, `node dist/cli.js doctor --results results/baseline/results.json`
reports the current median normal first-request context against 57,540 (zero sessions).
These requests include a tiny prompt; this is a fixed-context proxy, not a plan-limit saving.

## Shared long-session comparison — run this first for continuity evidence

All runners now default to a dry-run plan. Add **--run** to spend. Older examples
above without that flag now print plans only; saved earlier runs retain their meaning.
The shared comparison supersedes the independently seeded handoff test.

```bash
node scripts/paired.mjs --shared --repo ../express-test --tasks scripts/test1/shared-long.json
node scripts/paired.mjs --shared --repo ../express-test --tasks scripts/test1/shared-long.json --out results/shared-long --run
```

**15 sessions maximum**: three repetitions of one seed, continue fork, compact fork,
handoff-writing fork and fresh session. At most **132 prompts**, $2 per prompt and
$240 estimated run budget by default (`--prompt-cap` / `--budget` override).
The CLI budget can overshoot a model request; it is not a billing guarantee.
The seed has 24 related exploration, implementation and verification prompts covering
custom powered-by, noContent and ETag settings. After at least 12 prompts it branches
only when the last observed main-model input reaches 200,000 tokens. If all 24 finish
below that threshold, the experiment stops as incomplete. This workload is intended
to reach 200k; that expectation is **not yet measured**. Do not pad it with junk.

Each repetition snapshots the actual seed worktree. Every arm restores that snapshot
in the same worktree and forks the same seed session using documented
[--resume and --fork-session](https://code.claude.com/docs/en/cli-reference).
No transcript is copied. A handoff is generated on its own fork and pasted into the
fresh session; its creation cost is charged to fresh. Compaction uses `/compact` on
its fork and requires a compact-boundary event and a nonzero reported cost. Missing
stream evidence stops the run, rather than pretending compaction was free. Headless
compaction on 2.1.295 remains a live compatibility check, not an asserted capability.
Arm order rotates. Six identical remaining prompts run in each arm, followed by
independent header/status/body/chainability checks and the complete Express test suite.
The report includes the shared prefix cost in each arm's whole-task cost and separately
reports remaining cost. Three complete matched successes, consistent model identity,
and >=20% lower whole-task reported API cost are needed to pass. Incomplete results
have no saving percentage. API cost is still not subscription-limit use.

## Normal versus the audit's lighter configuration

Prepare an audit plan but **do not apply it to the real configuration** for this test.
The following preparation makes two private copies, omitting only the plan's selected
user definitions from the lighter copy. Replace PLAN with the printed manifest path.

```bash
node dist/cli.js audit --plan --json
node scripts/profiles.mjs --plan PLAN --out results/setup-profiles --run
node scripts/paired.mjs --setup-compare --repo ../express-test --tasks scripts/test1/shared-long.json --profiles results/setup-profiles --reference results/ablate/results.json --out results/setup-long --run
```

Preparation: **0 sessions**. Comparison: **6 sessions**, 180 prompts maximum, $2 per
prompt, $360 estimated run budget. Every arm runs all 24 prefix prompts plus the same
six finishing prompts, from clean worktrees at the same commit, in alternating order.
This comparison measures setup, so its prefixes are intentionally independent; the
continue/compact/fresh comparison above is the one requiring shared session state.
Each setup arm must actually reach 200k. Costs, spread and behavioral gates match above.

[CLAUDE_CONFIG_DIR](https://code.claude.com/docs/en/settings) is documented to relocate
settings, history and plugins. The runner points it at these copies. It never copies
credentials, account files, past sessions, memory indexes or global MCP settings, and
never runs a login helper. The copied profiles may need your ordinary login setup;
if authentication is unavailable, the run stops. No authentication workaround is supplied.
Settings with environment/auth controls, symlinked definitions or possible credential
files cause preparation to stop rather than copy them. Copies are a controlled setup,
not automatically identical to your real normal setup. Plugin dependencies and custom
paths may need your review. Original settings/definitions are never changed.

If global MCP servers are required, supply a separately reviewed configuration using
`--mcp-config PATH` on the comparison; both arms get the same file. On each first
request the runner checks agent, skill, plugin and MCP counts against the supplied
normal reference, subtracting only planned removals for lighter. A mismatch stops the
run; it does not become a result for “normal”. Counts are necessary but do not prove
identical prompt contents. Definition hashes must remain unchanged after preparation.
History/memory were excluded for privacy; any effect of those omissions remains a
limitation even if counts match. A zero-item or unresolved audit plan cannot be tested.

## Measure the first request after a real audit change

After the listing check and your review/application of the plan:

```bash
node scripts/baseline.mjs --normal-only --out results/baseline-after --run
node dist/cli.js doctor --results results/baseline-after/results.json --save-baseline
```

**3 sessions**, $0.25 per prompt, then **0** for doctor. Before 57,540; after the saved
median. Saving a baseline enables the optional status-line ratio and `/vigil:kept`'s
first-request number. To repeat both baseline arms, omit `--normal-only` (**6 sessions**).
Baseline and shared runners refuse existing output directories so earlier evidence
is not overwritten. New result folders are private and ignored by git.

### Saved short handoff result, updated 2 Dec

Three pairs completed (36 CLI calls, nine distinct sessions including fresh restarts).
Corrected 2 Dec: the first figure (40.4% lower) was wrong. Claude Code reports cost as a running total for a session, on resume and on fork (checked with four one-turn sessions), and the runner added those totals up, so continued sessions were counted several times. With each call counted once: continue $0.479 / $0.282 / $0.370, fresh $0.295 / $0.325 / $0.371. Paired change -38%, +15%, 0%; means $0.377 against $0.330 (-12%), carried by one slow continue run. That is no clear difference at this session size (about 45k tokens of context).
The harness recorded 2/3 successes for fresh and 3/3 for continue: **pass=false**.
The fresh failure log ends with 1,295 passing tests; the original harness did not save
exit status/signal, so the discrepancy remains unresolved. Do not equate this with a
proven code failure or reinterpret it as a pass. Independently run short prefixes also
prevent a shared-state causal claim. Both runners now retain grader exit status, signal and process error in .check.json files.

## Job 3 — new prepared checks (not run by Codex)

The external `shared-long-100k` run is owned by Sam's terminal. Do not edit its grader,
workload or results while it runs. The current runner subtracts cumulative session cost
at each resume/fork; token usage remains per invocation. An earlier 40.4% claim
was wrong and has been corrected: short handoff work showed no clear cost difference.

All commands below default to a dry-run plan; --run is the spending action. New result
directories are required. No authentication probes, credential copying or keep-alives.

| Question                                            | Command                                                                                                                                                           | Sessions / caps                                                              |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Do terminal-only notices affect print-mode context? | `node scripts/notice-check.mjs --run`                                                                                                                             | 2; $0.25 per prompt                                                          |
| Does shortening a truly 200k session help?          | `node scripts/paired.mjs --shared --repo ../express-test --tasks scripts/test1/shared-200k.json --out results/shared-200k --run`                                  | Up to 15; 150 prompts maximum, $2/prompt, $240 estimated total cap           |
| Does compacting before a cold resume help?          | `node scripts/paired.mjs --cold --repo ../express-test --tasks scripts/test1/shared-long.json --threshold 100000 --idle-minutes 61 --out results/cold-long --run` | Up to 12; 129 prompts, $2/prompt, $240 estimated total cap; 366 idle minutes |
| Can concise prose reduce total use without harm?    | `node scripts/paired.mjs --repo ../express-test --tasks scripts/test1/reply-long.json --arms standard,concise --out results/reply-length --run`                   | 6; 180 prompts, $2/prompt, up to $360 from prompt caps                       |
| What does the setup load now?                       | `node scripts/baseline.mjs --normal-only --out results/baseline-current --run`                                                                                    | 3; $0.25/prompt                                                              |

CLI caps can overshoot one request. The 200k workload reads relevant whole modules and
regression files and runs verbose full-suite checks; it does not invent padding. Failure
to reach the actual threshold is incomplete evidence. Never silently lower the threshold
and label it 200k. The 100k result applies only to its measured checkpoint population.

The cold arms fork the same seed and restore the same worktree. Warm runs first; cold
waits without making calls; compact-cold compacts then waits. The first resumed request
must show predominantly reads for warm and writes for both cold arms, otherwise the run
stops. Fixed warm-first order and shared service caches are limitations. Measured wait,
first-resume usage, per-call cost, full-task costs and behavior checks are retained.
The 61-minute choice follows this scan's transition near one hour, not a universal TTL.
This cold comparison branches at 100k explicitly; it does not pretend the older workload
reaches 200k. The separate larger-read fixture tests the 200k question.

The reply experiment appends a short instruction only in its concise arm; all other CLI
settings match. The instruction's input cost counts. Independent prefixes and service
variance remain; all three behavior checks must pass. No reply-shortening product feature
is enabled by this experiment. Subagent startup is only ~0.42% of measured weighted use;
no extra paid delegation experiment is recommended before the larger levers are resolved.

The notice test checks only print mode. Equal input sizes and no sentinel echo are smoke
evidence, not proof for every event/version. Interactive/IDE/desktop rendering still needs
observation in Sam's ordinary session; no uncapped interactive paid run is automated.
Unsupported terminal notifications must remain silent, never become model context.

Zero-session preparation/report commands:

```bash
node dist/cli.js levers --save --json
node dist/cli.js audit --all --measurements results/ablate/results.json
node dist/cli.js audit --plan --include-copies --json
node dist/cli.js doctor --results results/baseline-current/results.json --save-baseline
```

Only run a printed move script after reviewing its `afterMove` preview. Same-named copies
are listed once but retained in the preview; --include-copies includes eligible copies.
Synced skills remain protected. Plugin disable commands and per-project `/mcp` toggle
instructions live in the plan's review-commands.txt and are never executed by apply.sh.
Use `--before-results FILE` with doctor to choose a measured comparison baseline. Later
measurements above the lowest saved baseline by more than 1%/128 tokens warn of growth.
No last-week measurement is fabricated when only a current baseline exists.

Final Job 3 checkpoint (2 Dec, 10:54 UTC): the external 100k summary has 20 calls,
two sessions, one failed continue row, no compact/fresh rows and zero complete pairs.
There is no qualified cost spread or savings comparison. Its completion condition
was not met; the protected files remain frozen. No claim is made about terminal
liveness. Resolve that run before starting another experiment in the same project.

For a new normal/lighter comparison, the listing-count reference must describe the
current normal profile. The old pre-move ablation is stale for that purpose after
Sam's applied plan. Use a new ablation result path as --reference; the runner correctly
stops if agent/skill/plugin/MCP counts disagree. Do not reinterpret that stop as a
saving or bypass the count gate. Historical ablations remain useful for cost evidence.
