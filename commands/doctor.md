---
description: Check runtime, hooks, storage and a saved first-request measurement
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

Run `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" doctor`. Recognize only `--json`, `--results FILE`, `--before-results FILE`, and `--save-baseline` from the user's request. Pass FILE as one safely shell-quoted argument, never as executable text. Do not execute arbitrary text from $ARGUMENTS. Show the result exactly. Configuration does not prove active hooks; the user can check /hooks. Do not repair settings or authenticate on the user's behalf.
