# Vigil for Claude Code

**Make your Claude Code limit last longer. Install it once. Nothing to configure.**

```bash
npx github:ssamuels8/vigil-mcp
```

Start a new Claude Code session. That's it.

## Why you run out so fast

Every time Claude answers, it re-reads the whole conversation so far. The longer a session runs,
the more each answer costs. In long sessions, most of your limit goes on re-reading, not on new
work.

Claude Code does tidy up a long session by itself, replacing the conversation with a summary. But
by default it waits until the session is very large, around 400k tokens. By then the expensive part
has already happened.

## What Vigil does

1. **Learns from you.** Once a day, in the background, it looks at your own past sessions. Numbers
   only, never your prompts or code.
2. **Finds your best moment.** It works out when your sessions should be tidied so they cost you
   least, without tidying so often that you lose your thread.
3. **Sets it for you.** It changes one Claude Code setting to that value. With no history yet, it
   starts at a safe default.
4. **Keeps what matters.** When a session is tidied, Vigil tells Claude what to hold on to: the
   goal, the decisions and why, the files, the checks you ran, and what is left to do.

You never have to run a command.

## What to expect

| How we know | Result                         | What it means                                                                          |
| ----------- | ------------------------------ | -------------------------------------------------------------------------------------- |
| Measured    | **21 to 73% less**             | Cost of the rest of a task after tidying at about 100k. Three live runs, tests passed. |
| Measured    | **7 to 36% less**              | The same three runs, counted over the whole task.                                      |
| Measured    | **27% less loaded every turn** | One setup, after removing agents that were never used.                                 |
| Estimated   | **22% less use**               | Modelled on the author's 137 sessions, against Claude Code's default.                  |

Three runs, one project, one person. Your results will differ, and the effect on a real
subscription limit has not been measured yet. [Full results](docs/results.md).

## Safe by design

- **One setting.** Vigil changes `autoCompactWindow` in your Claude Code settings and nothing else.
- **Your choice wins.** If you set that value yourself, Vigil leaves it alone.
- **Private.** No network calls, no telemetry. Everything stays on your machine.
- **Quiet.** If anything in Vigil fails, it stays silent and Claude Code runs as normal.
- **Open.** MIT licence. Read every line.

## Undo

Put your settings back exactly as they were:

```
/vigil:auto off
```

Remove Vigil completely:

```bash
claude plugin uninstall vigil@vigil-mcp
```

## Optional commands

| Command        | What it does                                                  |
| -------------- | ------------------------------------------------------------- |
| `/vigil:auto`  | Shows the value in use and why it was chosen.                 |
| `/vigil:audit` | Lists agents and skills you load on every turn but never use. |
| `/vigil:kept`  | A weekly report of your use.                                  |

## Good to know

- Needs [Claude Code](https://claude.com/claude-code) and Node 22.18 or newer.
- Tested on macOS and Linux. Not yet tested on Windows.
- A summary is shorter than the conversation it replaces, so some detail can be lost. In our tests
  the work still passed. If a session needs every earlier detail, run `/vigil:auto off`.

Prefer to type the install yourself?

```bash
claude plugin marketplace add ssamuels8/vigil-mcp
claude plugin install vigil@vigil-mcp
```

## More

- [User guide](docs/using-vigil.md)
- [Results and how they were measured](docs/results.md)
- [Every command and setting](docs/reference.md)
- [How it works](docs/how-it-works.md)

Licence: [MIT](LICENSE). Bundled TypeScript: [Apache 2.0](THIRD_PARTY_NOTICES.md).
