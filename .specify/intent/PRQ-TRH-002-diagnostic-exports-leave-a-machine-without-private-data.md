---
title: "PRQ-TRH-002 — Diagnostic exports leave a machine without private data"
sidebar_position: 2
description: "Any diagnostic export produced by tracehound carries only the aggregate counts, the redacted program names, and the hashed session and trace identifiers, with no code, paths, prompts, hostnames, or secrets."
draft_state: ai-generated
---

# PRQ-TRH-002 — Diagnostic exports leave a machine without private data

> **Vision:** [VIS-TRH-001](../vision/VIS-TRH-001-unified-read-only-observability-and-safe-diagnostics.md)

## Statement

Any diagnostic export or shareable diagnostic report produced by tracehound shall contain only the aggregate counts, timings, allowlisted structured event identifiers and severity counts, structural diff deltas, redacted program names, and unsalted SHA-256 hashes of session, trace, and build identifiers that the Terms section of [the system requirements](../system-requirements/tracehound.md) allowlists.

## Rationale

Sharing machine telemetry for cross-user optimization benchmarks only works if the developer can inspect a guaranteed zero-private-data JSON document before voluntarily uploading the diagnostic export, while local logs remain completely unobstructed.

## Scope

**In scope:** the local allowlist-only anonymized JSON export (`export-diagnostics --anonymized`) passed through `@cmoniq/cmoniq-redactor` for developer inspection before sharing.

**Absolute prohibition:** tracehound never exports raw log lines, message bodies, prompts, source code, file paths, hostnames, or unhashed session or trace identifiers, never makes a network call, and never uploads an export automatically.

**Not in scope:** uploading exports to a remote service, running the closed-source optimization analyzer, or Pro shareable reports (`report --anonymized`, owned by `tracehound-pro`).

## Assumptions

- `@cmoniq/cmoniq-redactor` provides `redactObject` and `redactText` as a second gate behind the allowlist (owner: `redactor`).

## Success evidence

An export from an archive containing prompts, code, file paths, hostnames, and email-like strings contains none of the prompts, code, file paths, hostnames, or email-like strings, and produces only the aggregate counts, the redacted program names, and the unsalted SHA-256 hashes of the session and trace identifiers.

See [UC-TRH-003](../use-cases/UC-TRH-003-produce-an-anonymized-diagnostic-export-for-review-before-sharing.md).
