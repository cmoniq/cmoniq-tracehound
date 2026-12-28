| Option | What it does |
| :--- | :--- |
| `--dir <path>` | The folder with the archives (default: `$CMON_LOG_DIR`, else `~/.local/state/cmon-logging`) |
| `--since <window>` | Only what happened since the window: an ISO timestamp (`2026-12-12T00:00:00Z`) or a length of time (`30m`, `24h`, `7d`) |
| `--program <name>` | Only the runs or the lines of that program |
| `--limit <n>` | The most entries in the result (default: 50) |
| `--category <cat>` | Only problem lines in that category: `failure`, `refusal`, or `chatter` (`problems` only) |
| `--hide-old-builds` | Exclude entries from superseded older builds while keeping `current` and `unknown` (`problems`, `summary`, `runs` only) |
| `--siblings` | Add the lanes of the sibling tools that are installed (`session` and `trace` only) |
| `--anonymized` | The export carries no code, no path, no prompt and no secret (`export-diagnostics` only) |
| `--json` | The result as JSON on stdout |

A flag that belongs to another command is refused by name, the way an unknown flag is.

The result goes to stdout, the diagnostics go to stderr. The exit code is `0` for a result, `2` for
a command line that was used wrongly, and `1` for a command that could not do what it was asked -
a folder of the archives that cannot be read, for example: its archives would be missing from the
answer, so the answer would be a lie.
