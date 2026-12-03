---
description: Inspect local context costs and optional setup changes without changing settings
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

Run `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" audit` with only the recognized flags from $ARGUMENTS. Never interpolate arbitrary argument text into a shell command.

Forward only --all, --json, --plan, --include-project, --include-copies, --measurements FILE and --skill-budget-chars NUMBER; reject other arguments. Pass FILE as one safely shell-quoted argument and NUMBER as a positive integer. --include-copies applies to eligible backup agents. Show the output exactly. Do not execute any suggested commands. Unknown costs are unknown; never claim an unused plugin or savings without measurements.
