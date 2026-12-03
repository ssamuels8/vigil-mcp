# Results and how they were measured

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
