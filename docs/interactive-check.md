# Host delivery checks — 0.4.0

Codex has not verified interactive, IDE or desktop delivery. Record the host and Claude
version yourself. Use an ordinary session you already planned to run: zero extra model
sessions are prescribed here. Slash commands and prompts consume your session budget;
this checklist imposes no claim of an interactive spending cap.

1. With defaults, startup and normal turns must be silent. `/hooks` should list
   SessionStart, Stop, UserPromptSubmit, PreToolUse and PostToolUse. Doctor checks
   packaged hooks, not that the host actually invoked them.
2. Compare `/context` around an ordinary turn. No Vigil notice or shortened output
   should appear by default. No raw session text needs to be shared.
3. If testing opt-in notices, merge `meter:true` or `cold:true` into your private
   Vigil config yourself, then restore false afterward. Cold requires a recent
   `node dist/cli.js levers --save` (zero model calls). In a genuinely large idle
   session, a cold notice should be one terminal line and the turn should proceed.
   At 100k/200k/400k the meter should appear once per threshold/session, never twice in
   a turn or again after compaction. Check locally that no notice entered model
   context; unsupported hosts must remain silent. Do not share private transcripts.
4. If already testing handoff for a real task, review the <=3,000-character text
   and paste it into a new session. No outside-project file read is required.
   Count that session in your task's budget and verify the same remaining work;
   a smaller context alone is not success or a cost saving.
5. A manually configured status line should show context approximately matching
   the latest payload and possible-cold idle information when evidence exists.
   Desktop/IDE hosts may not have a status line. Do not inject a model message as
   a fallback. Record unavailable features rather than forcing compatibility.
6. `enabled:false` and `VIGIL_MCP_DISABLED=1` must silence hooks, explicit CLI reports
   and status rendering. Disabling the plugin or removing --plugin-dir requires
   your own normal host controls. Vigil never edits those settings.

The capped, automated print-mode smoke check is `node scripts/notice-check.mjs --run`:
two tiny sessions, $0.25 per prompt; omit --run for its plan. It does not prove
interactive rendering or every hook event. Keep notices off until host delivery and
net task benefit have been measured.
