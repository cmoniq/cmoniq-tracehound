---
title: "UC-TRH-001 — Find out what happened in a run, session, or trace on a machine"
sidebar_position: 1
description: "Inspect recent runs, problems, summaries, sessions, and traces from cmon-logging archives via tracehound."
draft_state: ai-generated
---

# UC-TRH-001 — Find out what happened in a run, session, or trace on a machine

> **Status:** Implemented.
>
> **Required by:** [PRQ-TRH-001](../intent/PRQ-TRH-001-machine-history-in-cmon-logging-archives-is-inspectable-in-one-read-only-place.md)

- **Primary actor:** the developer. **Supporting actor:** a coding agent using the skill `use-tracehound`.
- **Story:** A background task failed overnight. The developer asks an agent what went wrong. The agent runs `tracehound summary --since 24h --json`, then `tracehound problems --since 24h --json` to get the failing trace identifier, and then `tracehound trace <id> --json` to read the full sequence of events in chronological order without grepping log files by hand.
- **Trigger:** the developer or an agent needs to inspect recent runs, problems, a session, or a trace.
- **Preconditions:** the machine has a cmon-logging archive folder, or the developer or the coding agent provides an explicit `--dir` path.
- **Basic flow:**
  1. The developer or coding agent invokes tracehound with `runs`, `session <id>`, `trace <id>`, `problems`, or `summary`, the query options `--program`, `--since`, and `--limit`, an optional archive path (`--dir`), and optional JSON output (`--json`).
  2. tracehound scans the `.log` and `.jsonl` archives in the program subfolders with the `parseLogLine` function of `cmon-logging` and ignores `<program>_csummary.log`.
  3. tracehound keeps the lines that the `--program` and `--since` options keep, keeps the entries that the command matches — the archive files that hold at least one kept line for `runs`, the lines whose session correlation ends with the id and the lines of the session archive whose name carries the id for `session`, the lines whose trace is the id for `trace`, the `WARN` and `ERROR` lines for `problems`, and the programs of the kept lines for `summary` — orders the entries as the command requires, cuts the ordered entries to the number that the `--limit` option asks for, formats the entries, and writes the result to `stdout` (with diagnostics on `stderr`) and exits `0`.
- **Alternative flows:**
  - 1a. The default archive folder does not exist → tracehound returns an empty result and exits `0`.
  - 1b. An explicit `--dir <path>` does not exist → tracehound refuses the call on `stderr` and exits `2`.
  - 2a. An archive folder or program subfolder exists but cannot be read → tracehound reports the read error on `stderr` and exits `1` rather than returning a partial result.
- **Postconditions:** tracehound creates, changes, and deletes no archive file; the developer or the coding agent has the exact matching entries, the total count, and the returned count.
- **Acceptance criteria:** `test/tracehound-queries.test.ts` and `test/tracehound-cli.test.ts` verify text and JSONL parsing, the ordering of every command (`runs` and `problems` newest first, `session` and `trace` oldest first), the filters of the command line, the fields `total` and `count` of a result, the empty default folder, the missing `--dir` refusal (exit `2`), and the unreadable folder error (exit `1`).

Covered by SRQ-TRH-001, SRQ-TRH-002, SRQ-TRH-003, SRQ-TRH-006, SRQ-TRH-007, SRQ-TRH-008, and SRQ-TRH-018 in [the system requirements](../system-requirements/tracehound.md).
