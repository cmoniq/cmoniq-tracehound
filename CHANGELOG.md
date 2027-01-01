# Changelog

All notable changes to `@cmoniq/cmoniq-tracehound` are documented in this file.

## 0.8.1 - 2027-01-01

### Changed

- `tracehound session` now matches whole session IDs (without substring collisions across hosts) and exits with an error when no matching session is found.

### Documentation

- Updated reference docs and `README.md` with whole session ID matching, connection liveness inspection, and documented user workflows (`WORKFLOWS.md`).

## 0.8.0 - 2026-12-31

### Added

- Provide the Activity map layer for cross-tool system maps.

### Documentation

- Document the tracehound Activity map layer.

## 0.7.0 - 2026-12-30

### Added

- Add category-driven `triage_status` to summary and run listings, along with per-run category classifications.

### Changed

- Require `@cmoniq/cmoniq-rizzler` `^0.8.0`.

### Fixed

- Isolate the `tracehound` test suite from host `cmoniq-tools.json` and ambient environment variables.

### Documentation

- Document `triage_status` and run categories in the reference documentation.

## 0.6.0 - 2026-12-28

### Added

- Classify problem categories and build freshness across CLI queries.
- Add an optional extension seam with `cmoniq-tools.json` and XDG data directory fallback resolution, and export streaming scanner helpers.

### Changed

- Tag the bundled `use-tracehound` skill with `followUpCheck` metadata and require `@cmoniq/cmoniq-config` `^0.8.0`, `@cmoniq/cmoniq-ide-adapter` `^0.14.0`, and `@cmoniq/cmoniq-rizzler` `^0.5.0`.

### Fixed

- Surface `rizzplay`-store and leftover-file drift during lifecycle checks.
- Skip CLI telemetry during anonymized exports and reports.

### Documentation

- Document problem category and build freshness query options, as well as extension seam and fallback resolution, in the technical reference.

## 0.5.0 - 2026-12-24

### Added

- Add opt-in telemetry (`tracehound telemetry`), feedback submission (`tracehound feedback`), `doctor` telemetry status, opt-in lifecycle pulses, local usage recording, and `rizzplay` `pushFunction` integration.

### Changed

- Require `@cmoniq/cmoniq-config` `^0.5.0`, `@cmoniq/cmoniq-logging` `^0.7.0`, and `@cmoniq/cmoniq-ide-adapter` `^0.8.0`.

### Documentation

- Document `tracehound telemetry` and `tracehound feedback` across `README.md`, `docs/reference.md`, and `llms.txt`.

## 0.4.1 - 2026-12-23

### Fixed

- Disable file logging on read-only query commands so inspections leave no log noise behind.
- Wire `--purge` into the `tracehound uninstall` report so purge actions are reported accurately.

### Documentation

- Document both bundled skills and the exact behavior of `tracehound uninstall --purge`.

## 0.4.0 - 2026-12-22

### Added

- Add `init`, `update`, `doctor`, and `uninstall --purge` lifecycle commands with deterministic `--json` output, and ship the compiled `install-tracehound` bootstrap skill.

### Changed

- Relicense `@cmoniq/cmoniq-tracehound` from FSL-1.1-ALv2 to Apache-2.0, update package `homepage` to `https://cmoniq.eu/#tool-tracehound`, add thin GitHub Actions CI workflow and live npm/CI badges, and require `@cmoniq/cmoniq-config` `^0.4.0` and `@cmoniq/cmoniq-ide-adapter` `^0.7.0`.

### Fixed

- Refuse the unsupported `--ide` flag on `tracehound uninstall`.

### Documentation

- Document `init`, `update`, `doctor`, and `uninstall --purge`, remove `--ide` from the uninstall reference, align Clean Uninstall instructions, and embed an architecture diagram across `README.md`, `docs/`, and `llms.txt`.

## 0.3.1 - 2026-12-22

### changed

- update rizzdeck and compiled skills for --since, no-network, and redactor refusal (SRQ-TRH-005, SRQ-TRH-006)
- ship verbatim FSL-1.1-ALv2 LICENSE and widen @cmoniq/cmoniq-ide-adapter to ^0.5.0 (SRQ-HRN-116)

### fixed

- handle redactor failure explicitly and prove offline export-diagnostics contract (SRQ-TRH-005)
- support --version and -V in the tracehound CLI (SRQ-HRN-093)

### Documentation

- document --since window and redactor failure handling in reference.md (SRQ-TRH-005)

## 0.3.0 - 2026-12-22

### Added

- Add `tracehound uninstall` (`[--ide <ide>] [--dry-run] [--json]`) to remove installed `use-tracehound` IDE skill files and unregister `tools.tracehound` from `cmoniq-tools.json`.

### Documentation

- Document `tracehound uninstall` in `README.md`, `docs/quickstart.md`, `docs/reference.md`, and `llms.txt`.

## 0.2.1 - 2026-12-22

### Fixed

- Pre-filter archive files by program and modification time and stream query reads with bounded memory.
- Stage TypeScript build output and swap compiled files into `dist/` atomically during rebuilds so concurrent readers never observe missing modules.

## 0.2.0 - 2026-12-21

### Added

- Read-only archive inspection (`runs`, `session`, `trace`, `problems`, `summary`) across `.log` and `.jsonl` archives with recorded `build_id` provenance.
- Optional `--siblings` read-only sibling-tool lanes for inspecting cross-tool session context.
- Allowlist-only `export-diagnostics --anonymized` with a second redactor gate and zero network calls.
- Compiled `use-tracehound` skill (`install-skill`, `check-skill`, `remove-skill`) across OpenCode, Claude Code, Codex, and Antigravity.
- Public Tier 2 kit (`README.md`, `docs/quickstart.md`, `docs/reference.md`, `llms.txt`, and `assets/`).

### Changed

- Resolved tool registry and archive state roots via `@cmoniq/cmoniq-config`.
- CLI refusals name the invalid value and provide a runnable recovery command.

### Fixed

- `rattorney` sibling lane queries read-only JSON status cleanly.
