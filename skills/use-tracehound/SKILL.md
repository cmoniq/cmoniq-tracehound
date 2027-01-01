---
name: "use-tracehound"
description: "Use the tracehound CLI to read the cmon-logging archives of a machine - the runs, the lines of a session, the lines of a trace, the problems, the summary, the lanes of the sibling tools and the anonymized export - instead of grepping the log files by hand."
license: "Apache-2.0"
---

# Using `tracehound`

## What `tracehound` is

`tracehound` is the read-only inspector of the archives of cmon-logging. It answers the questions
an agent has about a machine without opening the log files by hand and without reading the store
of another tool.

## When to use it

Use `tracehound` when the question is about **what happened**: which run failed, what a session
did, which lines belong to a trace, what warned in the last day, how many runs a program wrote.

Do not use it to change anything: `tracehound` never writes into an archive.

## The commands

```bash
tracehound runs [--limit <n>] [--program <p>] [--since <iso|24h>] [--hide-old-builds] [--dir <path>] [--json]
tracehound session <id> [--dir <path>] [--siblings] [--json]
tracehound trace <id> [--dir <path>] [--siblings] [--json]
tracehound problems [--since <window>] [--program <p>] [--category <failure|refusal|chatter>] [--hide-old-builds] [--dir <path>] [--json]
tracehound summary [--since <window>] [--program <p>] [--hide-old-builds] [--dir <path>] [--json]
tracehound connections [--since <window>] [--json]
tracehound export-diagnostics --anonymized [--since <window>] [--dir <path>] [--json]
tracehound map-layer [--since <window|all>] [--program <p>] [--dir <path>] [--json]
```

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

## The way an agent works with it

1. **Start with the summary.** It names the programs, the runs, the problem categories (`failure`, `refusal`, `chatter`), and build freshness (`current`, `superseded`, `unknown`) in one call:
   ```bash
   tracehound summary --since 24h --hide-old-builds --json
   ```
2. **Find the active failure.** Filter out expected guard refusals, operational chatter, and superseded older builds:
   ```bash
   tracehound problems --since 24h --category failure --hide-old-builds --json
   ```
3. **Read the story of one run.** The trace id of a problem line is the way into the run:
   ```bash
   tracehound trace 01JABCDEF --json
   ```
4. **Read the story of one session.** Give the whole id without its host: tools log one session under different hosts, and a part of an id is refused:
   ```bash
   tracehound session ses_123 --json
   ```

Every result that reads the archives carries the same fields: `command`, `dir`, `since`,
`program`, `count` (the entries in the result) and `total` (the entries that were found). A
result that was cut by `--limit` says so: `count` is smaller than `total`. The export has a
payload of its own.

The `build_id` of a run is the identity of the build that the run recorded in its end line, and
the `build_ids` of a session, a trace and of the problems name the builds whose archives wrote
the lines of the result. A run that recorded no identity is `unknown`: the identity is read as
it was recorded and never guessed from the checkout of the machine.

The runs are ordered by the moment they happened. The `time` of a run is that moment in
milliseconds since the epoch, so a reader can sort and compare the runs itself.

## The lanes of the sibling tools

`session` and `trace` answer with the lines of the archives. With `--siblings` they answer with
the lanes of the sibling tools as well - the read-only command that answers with JSON of each tool
that is installed on the machine:

```bash
tracehound session host:ses_123 --siblings --json
```

Each lane says what happened to it: `ok` with the JSON of the tool, `skipped` with the reason it
was not asked, `failed` with the reason it gave no answer. A tool that is not installed is
skipped, never an empty answer.

The candidates are `rattorney`, `squirrelevant`, `reqcoon` and `quotapus`. A tool is a lane when
the registry of the machine names it (`~/.config/cmoniq/cmoniq-tools.json`, or
`$CMONIQ_TOOLS_FILE`) and its command is on the `PATH`. A lane asks the tool; it never opens the
store of another tool.

## The anonymized export

`export-diagnostics --anonymized` answers with the numbers of a machine and with nothing else:

```bash
tracehound export-diagnostics --anonymized --since 7d --json
```

The payload holds the counts, the timings, the totals of the tokens and of the bytes, the cache,
the cuts, the names of the programs, and the SHA-256 of the ids of the sessions and of the
traces. `--since` keeps only lines at or after the window start. It holds no code, no path, no
prompt, no hostname and no secret - the fields of a line are read one key at a time, and every key
that is not on the list stays where it is. The payload goes through the redactor of the family
(`@cmoniq/cmoniq-redactor`) as the second gate, and zero network calls are ever made.

If `@cmoniq/cmoniq-redactor` fails, no export is written, the failure is reported on `stderr`, and
the command exits with a nonzero exit code.

The flag `--anonymized` is what the command asks for: without it the command is refused, because
there is no other export.

## The archives it reads

The folder of the archives holds one folder per program, and every archive is a `.log` or a
`.jsonl` file. The summary file of a program (`<program>_csummary.log`) holds the same lines as
the archives of that program and is never read as an archive of its own.

The lines are parsed by the library of cmon-logging itself (`parseLogLine`), so a text archive
and a JSONL archive are read the same way the family writes them. The `fields` of a line are an
object in a JSONL archive and the text of the fields in a text archive.
