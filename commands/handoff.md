---
description: Prepare a verifiable handoff to paste into a fresh session
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

Use this conversation only. Prepare JSON with:

- goal: the remaining goal, a string.
- decisions: objects {decision, reason}, including compatibility constraints.
- files: objects {path, from, to, change}, with verified current 1-based line ranges.
- verification: objects {command, result}, exact commands actually run and observed outcomes; never claim an unrun test passed.
- ruledOut: strings describing approaches tried and why they were rejected.
- next: concrete remaining actions, in order.
- unverified: tests not run, unknowns, and any line locations you could not verify.

Prefer under 3,000 characters, maximum 3,000. Do not copy secrets, raw tool output,
or old session logs. If a location is uncertain, put it in unverified rather than inventing a range.
Send the JSON on stdin to `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" handoff` using a
quoted heredoc with a delimiter absent from the JSON. For $ARGUMENTS, recognize only
--json; never interpolate arbitrary text into a shell command.

Show its pasteable restart text. The user can paste it into a fresh session without
reading outside the project. Mention /compact as the built-in alternative; no controlled
comparison yet proves which preserves the work more cheaply. Never compact or restart automatically.
