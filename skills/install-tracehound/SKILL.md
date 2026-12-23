---
name: "install-tracehound"
description: "Install, initialize, verify, update, or uninstall @cmoniq/cmoniq-tracehound on a developer machine using non-interactive CLI commands with --json output."
license: "Apache-2.0"
---

# Install tracehound

## Bootstrap

Use this skill when installing, initializing, diagnosing, updating, or removing `@cmoniq/cmoniq-tracehound`.

## Safety Invariants

- Always pass `--json` to lifecycle commands so machine-readable results stay on `stdout` and diagnostics stay on `stderr`.
- Preview `tracehound init --json` before applying changes; without `--yes`, `init` previews planned changes without writing files.
- `tracehound` is strictly read-only over `cmon-logging` archives; neither `init`, `update`, `doctor`, nor `uninstall [--purge]` ever modifies or deletes existing log archives.

## 1. Install

Requires **Node.js >= 22**.

```bash
node --version
npm install -g @cmoniq/cmoniq-tracehound
tracehound --version
```

## 2. Preview and Initialize

```bash
# Preview without modifying files
tracehound init --json

# Register tracehound in ~/.config/cmoniq/cmoniq-tools.json and install bundled skills
tracehound init --yes --json

# Optional: restrict skill installation to one IDE
tracehound init --yes --ide opencode --json
```

## 3. Verify with Doctor

```bash
tracehound doctor --json
```

Inspect every entry in `checks[]` (archive directory readability, tools registry entry, and installed skills). Pass `--dir <path>` to verify a custom archive directory. If any check reports `ok: false`, run its `remediation` command and re-run `tracehound doctor --json`.

## 4. Update

```bash
npm update -g @cmoniq/cmoniq-tracehound
tracehound update --json
tracehound doctor --json
```

`update` refreshes `tools.tracehound` registry metadata and installed skills idempotently.

## 5. Uninstall

```bash
# Preview removal without modifying files
tracehound uninstall --dry-run --json

# Remove installed skills and unregister tracehound (cmon-logging archives stay untouched)
tracehound uninstall --json

# The same removal; tracehound keeps no configuration of its own, so --purge has nothing to purge
tracehound uninstall --purge --json
```
