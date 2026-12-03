# Changelog

## 0.6.0 — 2026-12-03

- A window per project. A project with enough history of its own (about 300 requests and three
  long sessions) whose best window differs from your personal one gets its own value, written to
  that project's personal settings file (`.claude/settings.local.json`). Checked live: a project
  value of 100k won over a personal 150k and compacted near 70k.
- Same rules as before: one key, a value you set is never overridden, nothing is written where git
  would show it as a change, and `/vigil:auto off` puts every file back exactly.
- To do this the scan now notes which folder a session ran in. It is never printed or reported.

## 0.5.0 — 2026-12-03

- The model now follows 61 real compactions: a session comes back at its start-up size plus about
  13k, whatever it was compacted from. It replays past sessions with today's start-up size and
  reports the saving against Claude Code's default (about 400k), not against the past. For the
  owner's history that is 22% at 150k; the earlier 48 to 50% compared with an inflated past.
- A window is never set so low that a compacted session has under 60k of room before the next one.
- One line, once ever, when unused agents add 3k tokens or more to every turn.

- Tuned for people with no history yet: default window 150k; the model compacts 20k below the
  window as measured live; a window in place is kept while nearly cheapest; later changes are quiet.

- Install and forget: once a day, in a separate process, work out the best auto-compact window
  from local history and set `autoCompactWindow`. A value the person set is never overridden;
  `/vigil:auto off` restores the previous value exactly.
- Tell each compaction what to keep (PreCompact), unless the person gave their own instructions.
- Live shared-checkpoint comparison at about 100k: compact cost 21 to 73% less than continuing,
  fresh start 15 to 74% less, all nine runs passing. Context notice on by default from 100k, and
  silent while the window is managed.
- Runners count each call's cost once (reported cost is cumulative per session) and keep a
  finished result when the CLI is killed waiting on a background command.
- Audit lists agents whose names contain spaces and counts untyped launches as the built-in agent.

## 0.4.0 — 2026-12-02

- Document the applied 15,663-token (27.2%) loaded-context reduction; subscription savings remain unproven.
- Default all notices to silent; use terminal-only delivery, bounded 64 KiB reads and a 50 MB benchmark gate.
- Add aggregate cold-gap, context-band, compaction, subagent and output analysis.
- Add off-by-default cold warnings, possible-cold status, weekly three-number reports and two-line first-action guidance.
- Calibrate audit estimates, import measured ablations, preview recursive backup agents and prepare scoped plugin/MCP instructions.
- Save dated baselines and flag growth; cap explicit pasted handoffs at 3,000 characters.
- Preserve output explicitly requested by the user; outlines and caps remain off.
- Prepare capped 200k, cold-resume, concise-reply and terminal-notice experiments; no paid calls made by Codex.
- Expand source formatting, separate report/analysis helpers and gate tests with pinned Prettier.

## 0.3.0 — 2026-12-02

- Audit personal/project/plugin agent and skill listings, with usage ages and weekly estimates.
- Prepare reversible unused-definition plans; fail closed on ambiguous history or changed files.
- Compare saved first-request baselines and show weekly weighted use at 200k+ context.
- Improve handoff notes and paste-based restarts; show measured ratios in the optional status line.
- Prepare shared-checkpoint continue/compact/fresh and normal/lighter setup experiments.
- Require --run for experiment spending; never probe or change authentication.
- Document 18 saved live baseline/ablation requests. The 26,135-token fixed-context gap
  is measured; personal-agent attribution and 20% subscription savings remain unproven.
- Completed short handoff test shows no clear cost difference (pairs -38%, +15%, 0%; an earlier 40.4% figure double-counted resumed sessions) and only 2/3 recorded successes
  versus 3/3; an inconsistent check log leaves the failure reason unresolved. Nudges stay off.

## 0.2.0 — 2026-12-01

- Re-aim at accumulated context, based on a totals-only scan of 13,345 model requests.
- Add weekly real-usage reports, configured-context audit, private explicit handoffs,
  status-line context, and doctor checks.
- Add one-time welcome and opt-in context warnings. Make outlines and output caps
  opt-in because realistic savings have not been demonstrated.
- Protect deliberate full-content reads and error-heavy output from capping.
- Enforce private storage modes and fail-silent bounded hook input.
- Add repeated multi-prompt experiments, behavioral grading, spread reporting,
  and rejection of incomplete or mismatched comparisons.
- 20% subscription savings remain unproven. Authentication blocked new model tests.

## 0.1.0 — historical prototype

Settled-file outlines, command-output capping, local ledger, and paired task runner.
See README.md for measurements and known limitations.
