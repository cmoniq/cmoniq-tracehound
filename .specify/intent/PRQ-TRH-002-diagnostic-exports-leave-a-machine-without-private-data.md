---
title: "PRQ-TRH-002 — Diagnostic exports leave a machine without private data"
sidebar_position: 2
description: "Any diagnostic export produced by tracehound carries only allowlisted metrics, program names, and hashed IDs, with no code, paths, prompts, hostnames, or secrets."
draft_state: ai-generated
---

# PRQ-TRH-002 — Diagnostic exports leave a machine without private data

> **Vision:** [VIS-TRH-001](../vision/VIS-TRH-001-unified-read-only-observability-and-safe-diagnostics.md)

## Statement

Any diagnostic export produced by tracehound shall carry only allowlisted structural counts, timings, usage deltas, program names, and hashed identifiers, and shall carry no source code, file paths, prompts, hostnames, or secrets.

## Rationale

Sharing machine telemetry for cross-user optimization benchmarks only works if the developer can inspect a small, guaranteed zero-PII JSON document before voluntarily uploading it, while local logs remain completely unobstructed.

## Scope

**In scope:** local allowlist-only anonymized JSON export passed through `@cmoniq/cmoniq-redactor` for developer inspection.

**Absolute prohibition:** tracehound never exports raw log lines, message bodies, prompts, source code, file paths, hostnames, or unhashed session or trace identifiers, and never uploads an export automatically.

**Not in scope:** uploading exports to a remote service or running the closed-source optimization analyzer.

## Assumptions

- `@cmoniq/cmoniq-redactor` provides `redactObject` as a second gate behind the allowlist (owner: `redactor`).

## Success evidence

An export from an archive containing prompts, code, file paths, hostnames, and email-like strings contains none of those values and produces only the allowlisted numeric metrics, redacted program names, and SHA-256-hashed session and trace identifiers.

See [UC-TRH-003](../use-cases/UC-TRH-003-produce-an-anonymized-diagnostic-export-for-review-before-sharing.md).
