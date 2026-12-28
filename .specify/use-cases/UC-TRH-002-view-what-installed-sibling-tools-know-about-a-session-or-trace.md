---
title: "UC-TRH-002 — View what installed sibling tools know about a session or trace"
sidebar_position: 2
description: "Compose optional read-only JSON lanes from installed Cmoniq sibling tools on session and trace queries."
draft_state: ai-generated
---

# UC-TRH-002 — View what installed sibling tools know about a session or trace

> **Status:** Implemented.
>
> **Required by:** [PRQ-TRH-001](../intent/PRQ-TRH-001-machine-history-in-cmon-logging-archives-is-inspectable-in-one-read-only-place.md)

- **Primary actor:** the developer. **Supporting actors:** a coding agent; installed sibling Cmoniq tools (`rattorney`, `squirrelevant`, `reqcoon`, `quotapus`).
- **Story:** While investigating a session, the developer wants both the cmon-logging lines and the request records that `rattorney` holds for that session. The agent runs `tracehound session <id> --siblings --json`; tracehound invokes the read-only CLI of `rattorney`, includes the JSON answer of `rattorney` in the `rattorney` lane, and marks every candidate sibling tool that the list of Cmoniq tools does not name as `skipped` with the reason.
- **Trigger:** the developer or agent passes `--siblings` to `tracehound session <id>` or `tracehound trace <id>`.
- **Preconditions:** none (works whether the list of Cmoniq tools names zero, some, or all candidate sibling tools, and whether each named candidate sibling tool has an executable on `PATH`).
- **Basic flow:**
  1. tracehound reads `~/.config/cmoniq/cmoniq-tools.json` (or `$CMONIQ_TOOLS_FILE`).
  2. For each candidate sibling tool (`rattorney`, `squirrelevant`, `reqcoon`, `quotapus`) that the list of Cmoniq tools names, whose executable is on `PATH`, and whose sibling lane command answers for the requested command, tracehound runs the sibling lane command of the candidate sibling tool with a 5-second timeout: `rattorney request status --session <id>`, `squirrelevant doctor --json`, `reqcoon report --json`, `quotapus limits --json`.
  3. tracehound attaches each lane result (`ok` with the JSON of the candidate sibling tool, `skipped` with the reason, or `failed` with the reason) to the JSON output of the command and exits `0`.
- **Alternative flows:**
  - 1a. The list of Cmoniq tools does not name a candidate sibling tool, or the executable of a candidate sibling tool is not on `PATH` → tracehound marks the lane `skipped` with the reason and continues.
  - 2a. An invoked candidate sibling tool exits with a non-zero exit code, returns invalid JSON, or is still running when the 5-second timeout expires → tracehound marks the lane `failed` with the reason instead of hiding the failure behind an empty answer.
  - 2b. The command is `trace` (not `session`) → tracehound marks the lane of every candidate sibling tool whose sibling lane command answers for a session (`rattorney`) `skipped` with the reason.
- **Postconditions:** tracehound opens no sibling tool's private database and modifies no sibling tool state.
- **Acceptance criteria:** `test/tracehound-siblings.test.ts` verifies the candidate sibling tools that the list of Cmoniq tools names and the candidate sibling tools that the list of Cmoniq tools does not name, the candidate sibling tool whose executable is not on `PATH`, the candidate sibling tool that exits with a non-zero exit code, the candidate sibling tool that answers with something else than JSON, the candidate sibling tool that is still running when the 5-second timeout expires, the skipping of the lane of the session when the command line asked for a trace, and the refusal of `--siblings` on a command that has no sibling lane: the refusal writes `REFUSED: tracehound <command> does not know the flag "--siblings".` on stderr and exits `2`.

Covered by SRQ-TRH-004, SRQ-TRH-006, SRQ-TRH-007, and SRQ-TRH-008 in [the system requirements](../system-requirements/tracehound.md).
