<!-- generated: public-kit.docs-breadcrumb -->
<p align="left">
  <img src="../assets/icon.svg" alt="tracehound" width="28" height="28" align="absmiddle" />
  &nbsp;&nbsp;
  <a href="../README.md">README</a> &nbsp;/&nbsp; <a href="quickstart.md">Quickstart</a> &nbsp;/&nbsp; <strong>Technical Reference</strong> &nbsp;/&nbsp; <a href="../llms.txt"><code>llms.txt</code></a>
</p>
<!-- /generated -->

# tracehound Technical Reference

Complete CLI commands, flags, exit codes, archive resolution, sibling-lane protocol, allowlist-only diagnostics schema, and TypeScript library exports for `@cmoniq/cmoniq-tracehound`.

<!-- generated: public-kit.reference-jump -->
> **Jump to:** [CLI Commands](#cli-commands) · [Archive Resolution & Build Provenance](#archive-resolution--build-provenance) · [Sibling-Lane Protocol (--siblings)](#sibling-lane-protocol---siblings) · [Anonymized Diagnostics Export (export-diagnostics --anonymized)](#anonymized-diagnostics-export-export-diagnostics---anonymized) · [Bundled Skill & Rizzdeck](#bundled-skill--rizzdeck) · [TypeScript Library API](#typescript-library-api)
<!-- /generated -->

---

## CLI Commands

```text
tracehound <command> [options]
```

| Command | Positional args | Specific flags | Description |
| :--- | :--- | :--- | :--- |
| `runs` | — | archive flags | List archive runs ordered newest first by epoch moment |
| `session` | `<id>` | archive flags, `--siblings` | List entries matching session `<id>` ordered oldest first |
| `trace` | `<id>` | archive flags, `--siblings` | List entries matching trace `<id>` ordered oldest first |
| `problems` | — | archive flags | List `WARN` and `ERROR` entries ordered newest first |
| `summary` | — | archive flags | Count runs, lines, levels, errors, warnings, and time bounds per program |
| `export-diagnostics` | — | archive flags, `--anonymized` | Emit allowlist-only, redactor-scrubbed diagnostics JSON to `stdout` |
| `init` | — | `--ide <ide>`, `--yes`, `--dry-run` | Register `tools.tracehound` in `cmoniq-tools.json` and install compiled IDE skills (previews without `--yes`) |
| `update` | — | `--ide <ide>`, `--dry-run` | Refresh `tools.tracehound` registry metadata and installed IDE skills |
| `doctor` | — | `--dir <path>`, `--ide <ide>` | Verify archive directory readability, tools-registry entry, and installed IDE skills |
| `install-skill` | — | `--ide <ide>`, `--dry-run` | Install the compiled skills of the deck (`use-tracehound`, `install-tracehound`) into IDE skill folders |
| `check-skill` | — | `--ide <ide>` | Verify the installed skills match the compiled deck (exits `1` on drift) |
| `remove-skill` | — | `--ide <ide>`, `--dry-run` | Remove the recorded skill files of tracehound from IDE skill folders |
| `uninstall` | — | `--purge`, `--dry-run` | Remove the installed skills of tracehound and unregister `tools.tracehound` from `cmoniq-tools.json` |
| `telemetry` | `[status\|preview\|enable\|mute\|disable\|reset-id]` | — | Inspect, preview, enable, mute, disable, or rotate optional anonymous telemetry (`dailyPulse` defaults to off) |
| `feedback` | — | `--rating`, `--category`, `--summary`, `--origin`, `--dry-run`, `--send` | Preview (default) or send redacted voluntary product feedback |

### Options

Every command accepts `--json` and `-h` / `--help`. Unknown commands or flags belonging to another command are refused by name with exit code `2`.

| Flag | Commands | Value | Default / Behaviour |
| :--- | :--- | :--- | :--- |
| `--dir <path>` | Archive commands | Directory path | `$CMON_LOG_DIR`, else `$XDG_STATE_HOME/cmon-logging`, else `~/.local/state/cmon-logging` |
| `--since <window>` | Archive commands | ISO-8601 timestamp or relative window (`30m`, `24h`, `7d`) | All archive history |
| `--program <name>` | Archive commands | Program subfolder name | All programs |
| `--limit <n>` | Archive commands | Positive integer | `50` |
| `--siblings` | `session`, `trace` | Boolean | Off; queries installed candidate tools read-only |
| `--anonymized` | `export-diagnostics` | Boolean (required) | Refused with exit `2` if omitted |
| `--ide <ide>` | Lifecycle and skill commands | `opencode`, `claude-code`, `antigravity`, `codex` | All detected IDEs on the machine |
| `--yes` | `init` | Boolean | Apply changes instead of previewing |
| `--purge` | `uninstall` | Boolean | Purge the tool-owned configuration; tracehound keeps none of its own, so the shared `cmon-logging` archives stay untouched and the report lists no purged path |
| `--dry-run` | `init`, `update`, `install-skill`, `remove-skill`, `uninstall` | Boolean | Preview without writing or deleting files |
| `--json` | All commands | Boolean | Machine-readable JSON on `stdout` |
| `-h`, `--help` | Root and all commands | Boolean | Print usage for that command level and exit `0` |

### Exit Codes

| Exit code | Meaning |
| :--- | :--- |
| `0` | Success — result written to `stdout` |
| `1` | Runtime failure (unreadable archive folder, skill drift on `check-skill`) |
| `2` | Invalid CLI usage (unknown command/flag, missing `--dir` target, missing `--anonymized`) |

---

## Archive Resolution & Build Provenance

- **Default directory:** `$CMON_LOG_DIR` > `$XDG_STATE_HOME/cmon-logging` > `~/.local/state/cmon-logging`. A missing default folder returns an empty result (exit `0`); an explicitly passed `--dir` that does not exist exits `2`; an existing unreadable folder exits `1`.
- **Formats & deduplication:** Reads `.log` and `.jsonl` files inside `<dir>/<program>/` via `parseLogLine` from `@cmoniq/cmoniq-logging`, skipping rolling `<program>_csummary.log` files so lines are never double-counted.
- **Ordering:** `runs` and `problems` sort newest first by parsed epoch millisecond timestamp (`time`); `session` and `trace` sort oldest first. Every query result includes both `total` (before `--limit`) and `count` (after `--limit`).
- **Build identity:** Reads recorded `build_id` values from archive end lines without inspecting git checkouts; archives without a recorded build identity report `"unknown"`.

---

## Sibling-Lane Protocol (`--siblings`)

When `--siblings` is passed to `session <id>` or `trace <id>`, `tracehound` reads `~/.config/cmoniq/cmoniq-tools.json` (overridable via `$CMONIQ_TOOLS_FILE`) and invokes installed candidate tools whose executable is on `PATH` under a 5-second timeout:

| Candidate tool | Read-only lane command | Applies to |
| :--- | :--- | :--- |
| `rattorney` | `rattorney request status --session <id>` (stripping any `<host>:` prefix) | `session` |
| `squirrelevant` | `squirrelevant doctor --json` | `session`, `trace` |
| `reqcoon` | `reqcoon report --json` | `session`, `trace` |
| `quotapus` | `quotapus limits --json` | `session`, `trace` |

Each lane entry reports `{ tool, status: "ok" | "failed" | "skipped", reason, duration_ms, data }`. Unregistered tools, missing binaries, or session-only lanes during a `trace` query report `skipped`; non-zero exits, invalid JSON, or timeouts report `failed`.

---

## Anonymized Diagnostics Export (`export-diagnostics --anonymized`)

Output is constructed strictly from an allowlist and never reads source code, prompts, file paths, hostnames, or arbitrary log fields:

- **Allowlisted telemetry keys:** `tokens_in`, `tokens_out`, `bytes_in`, `bytes_out`, `cache_read_tokens`, `cache_write_tokens`, `cuts`, `cuts_deferred`, `duration_ms`.
- **Identifiers:** Session and trace IDs are replaced with unsalted SHA-256 hex digests; build identities are excluded.
- **Window:** `--since` keeps only the lines whose epoch moment is the moment of the window or later.
- **Second gate:** The complete payload passes through `@cmoniq/cmoniq-redactor` before being written to `stdout`. Zero network calls are ever made.
- **Failure of the second gate:** When `@cmoniq/cmoniq-redactor` does not complete successfully, no export is written, the failure is reported on `stderr`, and the command exits with a nonzero exit code.

---

## Bundled Skill & Rizzdeck

`skills/use-tracehound/SKILL.md`, `skills/install-tracehound/SKILL.md` and `rizzplay/tracehound.json` are compiled from `rizzdeck/` via `@cmoniq/cmoniq-rizzler`. When `rizzstructions` governs an IDE, `tracehound install-skill` defers to `rizzstructions` so the skill is not duplicated.

---

## TypeScript Library API

Importing `@cmoniq/cmoniq-tracehound` exposes the same read-only domain layer backing the CLI:

- **Archive scanning:** `scanArchives`, `listArchiveFiles`, `readArchiveLines`, `describeArchive`, `buildIdentitiesByArchive`, `programOfArchive`, `timeOf`, `unreadableFolders`
- **Queries:** `runsResult`, `sessionResult`, `traceResult`, `problemsResult`, `summaryResult`, `filteredLines`
- **Sibling lanes:** `composeSiblingLanes`, `SIBLING_LANES`, `attorneySessionId`, `readInstalledTools`
- **Diagnostics export:** `buildExport`, `anonymizedExport`, `hashId`
- **CLI & skills:** `runCli`, `parseCommandLine`, `installTracehoundSkills`, `checkTracehoundSkills`, `removeTracehoundSkills`, `uninstallTracehound`

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="quickstart.md">&larr; Back to Quickstart</a> &nbsp;&middot;&nbsp; <a href="../README.md">README</a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
