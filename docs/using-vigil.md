# Using Vigil

Vigil makes a Claude Code subscription limit last longer. You install it. That is the whole job.

## Install

```bash
npx github:ssamuels8/vigil-mcp
```

Start a new session. Nothing else to set up.

## What happens after install

1. **Day one.** Vigil sets Claude Code's auto-compact window to 150k. One line in the terminal tells
   you the value, what was there before, and how to undo it.
2. **Every day after.** In the background it reads your local session logs (usage numbers and which
   folder a session ran in, never text) and works out which window would cost you least. If a better one exists, it switches
   quietly.
3. **While you work.** When a session reaches the window, Claude Code compacts it by itself. Vigil
   tells the compaction what to keep: the goal, decisions, files, checks run, and what is left.
4. **Once, if it applies.** If agents you never use add 3k tokens or more to every turn, one line
   says so.

You do not need to run any command.

## Commands, if you want them

| Command           | What it does                                                          |
| ----------------- | --------------------------------------------------------------------- |
| `/vigil:auto`     | Shows the window in use and why it was chosen.                        |
| `/vigil:auto off` | Puts your settings file back exactly as it was and stops managing it. |
| `/vigil:auto on`  | Starts managing it again.                                             |
| `/vigil:audit`    | Lists agents and skills you load on every turn but never use.         |
| `/vigil:kept`     | Weekly report of your use.                                            |
| `/vigil:doctor`   | Checks the install.                                                   |

## What it will not do

- It changes one key, `autoCompactWindow`, in `~/.claude/settings.json`. Nothing else.
- A project with enough history of its own gets its own value, in that project's personal
  settings file (`.claude/settings.local.json`). It is never written where git would show a change.
- If you set that key yourself, your value stays.
- It never moves or deletes your agents or skills. `/vigil:audit` only prepares scripts you can run.
- No network calls. No telemetry. Session text is never read or stored.
- If anything in Vigil fails, it stays silent and Claude Code runs as normal.

## What to expect

- **Measured:** compacting at about 100k made the rest of a task cost 21 to 73% less in three live
  rounds, with tests still passing. Over the whole task that was 7 to 36% less.
- **Measured:** removing unused agents cut one setup's per-turn load from 57,540 to 41,877 tokens.
- **Estimated:** for the author's history, a 150k window models as 21% less use than Claude Code's
  default.
- **Not measured:** how much longer a real subscription limit lasts. Results will differ by person.

A compaction replaces the conversation so far with a summary. Detail can be lost. If a session
needs every earlier detail, raise the window yourself or run `/vigil:auto off`.
