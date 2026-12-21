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
- **Story:** Before voluntarily submitting machine metrics for an optimization report, the developer runs `tracehound export-diagnostics --anonymized --since 7d --json`, inspects the output JSON to confirm it contains only counts, timings, token/byte deltas, cache metrics, cut counts, program names, and hashed IDs, and then decides whether to share it.
- **Trigger:** the developer or agent runs `tracehound export-diagnostics --anonymized`.
- **Preconditions:** the machine has a cmon-logging archive folder (or `--dir`).
- **Basic flow:**
  1. tracehound scans the archive folder (filtered by optional `--since`) and extracts only the allowlisted telemetry keys, aggregate counts, program names, and unsalted SHA-256 hashes of session and trace IDs.
  2. tracehound passes the complete payload through `@cmoniq/cmoniq-redactor` (`redactObject`).
  3. tracehound writes the anonymized JSON to `stdout` and exits `0`.
- **Alternative flows:**
  - 1a. `--anonymized` is omitted → tracehound refuses the command on `stderr` and exits `2` because no non-anonymized export exists.
- **Postconditions:** no archive file was changed, no network call was made, and no code, path, prompt, hostname, or secret appears in the output.
- **Acceptance criteria:** `test/tracehound-export.test.ts` verifies allowlisted metrics, SHA-256 ID hashing, absence of prompts/code/paths/hostnames, redaction of sensitive program names, and exit `2` refusal when `--anonymized` is omitted.

Covered by SRQ-TRH-001, SRQ-TRH-002, SRQ-TRH-005, and SRQ-TRH-006 in [the system requirements](../system-requirements/tracehound.md).
