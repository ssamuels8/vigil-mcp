# Behavior contract — 0.4.0

The default hook response is empty, with exit code 0. No automatic messages enter
model context. The plugin's own loaded metadata is separate fixed overhead; “zero”
below means zero added hook context, not a zero-cost plugin installation.
Commands run only when requested. A configured status line displays numbers by default;
Vigil cannot install it without changing Claude settings, so the user adds it themselves.

| # | Situation | Plugin action | User sees | Model sees / added context | Evidence |
|---|---|---|---|---|---|
| 1 | New project/session | No startup action by default | Nothing | Nothing / 0 | behaviour 01, context defaults |
| 2 | Under 50k | No threshold action | Nothing | Nothing / 0 | behaviour 02, notice boundary test |
| 3 | First threshold / repeat after compact | Opt-in notice once per threshold/session; otherwise silent | At most one terminal notice | Nothing / 0 | behaviour 03/21, context tests |
| 4 | Long idle | No default intervention; opt-in cold notice requires saved scan evidence | Possible-cold status when evidence is available | Nothing / 0 | cold tests; live rendering pending |
| 5 | Short idle | No cold action | Idle/status number only | Nothing / 0 | cold tests |
| 6 | Manual/automatic compact | Ignore older request size until a newer request exists | Unknown until refreshed | Nothing / 0 | behaviour 06/16 |
| 7 | Pasted handoff | No hook intervention; explicit note limited to 3,000 characters | Note text on request | User's explicitly pasted note | handoff validation; Sam's paste check |
| 8 | Subagent / many launches | No user notice for agent-scoped events; no delegation advice | Nothing | Nothing / 0 | behaviour 08/21 |
| 9 | Print/SDK run | Defaults silent; terminal notifications ignored by host | Nothing | Nothing / 0 | defaults tested; terminal delivery docs-only |
| 10 | Concurrent sessions/projects | Notice keys use session and request IDs | No cross-session suppression | Nothing / 0 | behaviour 10/21; actual concurrent-process marker test |
| 11 | Desktop/IDE without status line | No injected fallback | Nothing unless host supports chosen notification field | Nothing / 0 | behaviour 11; live surface check pending |
| 12 | No git/clone/monorepo/worktree/detached HEAD | Default hooks do not inspect git; optional outlines require proven settled files | Nothing by default | Nothing / 0 | behaviour 12 (actual clone/detached worktree/nested project); settled fixtures |
| 13 | Spaces/quotes/unicode/long/symlink paths | Paths passed as data; failures silent; unsafe writes rejected | Nothing on failure | Nothing / 0 | behaviour 13; property, plan and containment tests |
| 14 | Missing/read-only/full/corrupt storage | Missing private storage created only for requested features; exceptions pass through | Nothing from hooks | Nothing / 0 | behaviour 14, corrupt/config/symlink tests; full disk represented by write failures |
| 15 | Missing/old Node; other Claude versions | Shell suppresses startup errors; unknown host fields ignored | No hook error from launcher | Nothing / 0 | behaviour 15; doctor version tests; actual old-runtime behavior unverified |
| 16 | Missing/huge/truncated/new transcript format | Read at most final 64 KiB; return unknown when evidence unavailable | Unknown status or no notice | Nothing / 0 | behaviour 16, 50 MB benchmark |
| 17 | Update while open / disable | Keep old bundle chunks; master switch silences every entry point | Nothing after disabled | Nothing / 0 | packaged bundle and behaviour 17/22 |
| 18 | Another plugin answers same event | No default decision or context; optional notices never override another hook decision | At most Vigil's own opted-in notice | Nothing / 0 | behaviour 18; independent-output contract, host composition not live tested |
| 19 | Every registered hook on large history | Bounded tail, no full-history scan in hooks | No delay message | Nothing / 0 | serial benchmark fails at median >=100 ms including startup |
| 20 | Throw/hang/malformed/empty/unknown input | Silent success; stdin watchdog 1.8 s; outer host timeout remains | Nothing from Vigil | Nothing / 0 | behaviour 20; stalled stdin and bad-tool tests |
| 21 | Repeated events | At most one message per request and threshold/session | One line with number and action | Nothing / 0 | behaviour 21 |
| 22 | Disable switches | `enabled:false` or `VIGIL_MCP_DISABLED=1` silences hook/CLI/status line; separate feature booleans | Nothing | Nothing / 0 | behaviour 22 and configuration tests |

Opt-in outlines and caps change tool delivery, as documented; neither is proven to
save total use. Their parser/subprocess paths can exceed the normal-hook benchmark;
late responses are suppressed and host timeouts remain the final bound. The benchmark
covers default hot paths and opt-in metering/cold notices on a 50 MB transcript, not every possible
external tool/parser delay. No claim of “every environment tested” follows from fixtures.

[Current hook documentation](https://code.claude.com/docs/en/hooks) distinguishes
synchronous user warnings from model context; async responses can inject both fields.
Vigil uses neither async notices nor `additionalContext`. Optional notices use
`terminalSequence`, which the docs restrict to interactive rendering and ignore in
print/SDK mode. Unsupported hosts may ignore it. No hold is used: a hold could discard
the prompt and its reason can enter context. Live verification on 2.1.295 and desktop/IDE
surfaces remains required. SessionStart/Stop produce no decisions; Pre/PostToolUse
only change delivery under the separate, off-by-default experiments.
