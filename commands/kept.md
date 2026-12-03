---
description: Compare weekly first-request context, long-session use and cold rewrites
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

Run `node "${CLAUDE_PLUGIN_ROOT}/dist/cli.js" kept`. If the user asked for `--json`, append that literal flag. Do not execute arbitrary text from $ARGUMENTS. Show the output exactly, without extra commentary.
