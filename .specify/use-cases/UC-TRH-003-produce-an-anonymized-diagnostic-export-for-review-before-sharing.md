---
title: "UC-TRH-003 — Produce an anonymized diagnostic export for review before sharing"
sidebar_position: 3
description: "Generate an allowlist-only, redactor-checked diagnostic JSON export with hashed IDs for human review."
draft_state: ai-generated
---

# UC-TRH-003 — Produce an anonymized diagnostic export for review before sharing

> **Status:** Implemented.
>
> **Required by:** [PRQ-TRH-002](../intent/PRQ-TRH-002-diagnostic-exports-leave-a-machine-without-private-data.md)

- **Primary actor:** the developer. **Supporting actor:** a coding agent.
- **Story:** Before voluntarily submitting machine metrics for an optimization report, the developer runs `tracehound export-diagnostics --anonymized --since 7d --json`, inspects the output JSON to confirm it contains only counts, timings, token/byte deltas, cache metrics, cut counts, program names, and hashed IDs, and then decides whether to share the output JSON.
- **Trigger:** the developer or the coding agent runs `tracehound export-diagnostics --anonymized`.
- **Preconditions:** the machine has a cmon-logging archive folder: the path of `--dir` when the command line names it, the default archive folder otherwise.
- **Basic flow:**
  1. tracehound scans the archive folder (filtered by the optional `--since`) and extracts only the allowlisted telemetry keys, the aggregate counts, the program names, and the unsalted SHA-256 hashes of the session and trace IDs.
  2. tracehound passes the complete payload through `@cmoniq/cmoniq-redactor` (`redactObject`).
  3. tracehound writes the anonymized JSON to `stdout` and exits `0`.
- **Alternative flows:**
  - 1a. tracehound receives `export-diagnostics` without `--anonymized` → tracehound refuses the command on `stderr` and exits `2` because no non-anonymized export exists.
  - 2a. `@cmoniq/cmoniq-redactor` does not complete successfully → tracehound writes no export, reports the failure on `stderr`, and exits with a nonzero exit code.
- **Postconditions:** WHEN tracehound completes the anonymized export, tracehound shall change no archive file, make no network call, and place no source code, file path, prompt, hostname, or secret in the output.
- **Acceptance criteria:** `test/tracehound-export.test.ts` verifies the aggregate counts, SHA-256 ID hashing, absence of prompts/code/paths/hostnames, redaction of sensitive program names, the filter of `--since`, the JSON on `stdout` with exit `0` while every network door is closed, the exit `2` refusal when `--anonymized` is omitted, and the failure of the redactor (no export, a message on `stderr`, a nonzero exit code).

Covered by SRQ-TRH-001, SRQ-TRH-002, SRQ-TRH-005, SRQ-TRH-006, SRQ-TRH-007, and SRQ-TRH-008 in [the system requirements](../system-requirements/tracehound.md).
