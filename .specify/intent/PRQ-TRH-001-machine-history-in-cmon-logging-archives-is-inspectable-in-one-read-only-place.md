---
title: "PRQ-TRH-001 — Machine history in cmon-logging archives is inspectable in one read-only place"
sidebar_position: 1
description: "Every run, session, trace, problem, and program count in cmon-logging archives is inspectable through tracehound without changing any archive or opening another tool's store."
draft_state: ai-generated
---

# PRQ-TRH-001 — Machine history in cmon-logging archives is inspectable in one read-only place

> **Vision:** [VIS-TRH-001](../vision/VIS-TRH-001-unified-read-only-observability-and-safe-diagnostics.md)

## Statement

Every run, session, trace, problem, and program count recorded in the cmon-logging archives of a machine shall be inspectable through tracehound without modifying any archive and without opening the private store of another tool.

## Rationale

When a run fails or a session behaves unexpectedly, the developer and coding agents previously had to grep raw `.log` and `.jsonl` files by hand and stitch together timestamps across formats and tools. Keeping inspection in one dedicated read-only tool lets `cmon-logging` stay a pure logging library while giving agents and developers one consistent query surface.

## Scope

**In scope:** command-line inspection of runs, sessions, traces, problems, and summaries over text and JSONL cmon-logging archives; optional read-only sibling-tool lanes via installed tools' `--json` commands; skill delivery through `@cmoniq/cmoniq-rizzler`; and Free Core's optional Pro extension seam delegating `diff`, `report`, and `ui` to an installed `tracehound-pro` extension without affecting Free Core when absent.

**Absolute prohibition for the inspection:** while tracehound inspects the archives of a machine or asks a sibling tool for a lane, tracehound never creates, modifies, or deletes an archive file, never opens the private database or store of another tool, and never runs a command of another tool that changes state; the delivery of the skill of tracehound through the skill-installation API of `@cmoniq/cmoniq-rizzler` is not an inspection: the delivery writes the compiled skill files of tracehound into the skill folder of each agentic IDE to which rizzstructions does not deliver the skills of tracehound and writes the rizzplay of tracehound into the rizzplay store of the machine, and the delivery opens no private database of another tool.

**Not in scope:** writing or rotating log archives (`cmon-logging`); maintaining a database of its own; Pro failure diffing, shareable reports, and Web UI implementation (owned by `tracehound-pro`).

## Assumptions

- `cmon-logging` owns the archive text and JSONL line formats and exports `parseLogLine` (owner: `cmon-logging`).
- `~/.config/cmoniq/cmoniq-tools.json` lists the Cmoniq tools installed on the machine (owner: `@cmoniq/cmoniq-config`).

## Success evidence

Coding agents and the developer answer run, session, trace, problem, and summary questions through `tracehound` on both text and JSONL archives with zero archive mutations and zero direct reads of sibling tool stores.

See [UC-TRH-001](../use-cases/UC-TRH-001-find-out-what-happened-in-a-run-session-or-trace-on-a-machine.md) and [UC-TRH-002](../use-cases/UC-TRH-002-view-what-installed-sibling-tools-know-about-a-session-or-trace.md).
