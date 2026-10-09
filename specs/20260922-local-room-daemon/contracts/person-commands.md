# Contract: person-facing commands

These are the person's own commands, run in a terminal. None is an MCP tool; an agent cannot call
them.

| command | does | output |
|---|---|---|
| `landfall status` | asks the daemon for this workspace's terminal reader | one line: `🔴 landfall #<incident> · N new · M held · K votes awaited`, or `· disconnected`; nothing when no room is open here |
| `landfall rooms` | lists open rooms and their readers | one row per reader: room, reader name, kind, host, cursor, connected |
| `landfall held [--room <id>]` | lists shares held by the working-directory rule | id, sharer, when, what matched (first three) |
| `landfall allow-cwd [--room <id>]` | the person allows working-directory content for the room; releases every held share of that room | `released N share(s); working-directory content may now leave this machine for incident <id>` |
| `landfall held drop <id>` | discards one held share | `dropped <id>` |
| `landfall daemon` | runs the daemon in the foreground (spawned detached by `serve`; a person may run it by hand to read its log) | log lines to stderr |
| `landfall daemon stop` | asks the daemon to exit now | `stopped` |

The hook digest line for a hold (delivered by the prompt hook once per room while holds exist):

```
Landfall held 2 share(s) that name files in this working directory. Nothing left this machine.
Run `landfall held` to see them, `landfall allow-cwd` to let them through.
```
