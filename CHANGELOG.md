# Changelog

All notable changes to `@cmoniq/cmoniq-tracehound` are documented in this file.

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
