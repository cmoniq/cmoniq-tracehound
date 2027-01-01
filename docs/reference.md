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
| `runs` | — | archive flags, `--hide-old-builds` | List archive runs ordered newest first by epoch moment with `categories`, `triage_status`, and `build_status` freshness |
| `session` | `<id>` | archive flags, `--siblings` | List entries of the session with the whole `<id>` (with or without its `<host>:`) ordered oldest first; exit `1` when no entry matches |
| `trace` | `<id>` | archive flags, `--siblings` | List entries matching trace `<id>` ordered oldest first; exit `1` when no entry matches |
| `problems` | — | archive flags, `--category`, `--hide-old-builds` | List `WARN` and `ERROR` entries ordered newest first with `category` and `build_status` |
| `summary` | — | archive flags, `--hide-old-builds` | Count runs, lines, levels, categories, freshness, `triage_status`, and current build per program |
| `connections` | — | `--since <window>` | Compare runtime calls recorded by `cmon-logging` (`$XDG_STATE_HOME/cmoniq/connections`) against the shared interface map, reporting `mapped`, `place`, and unrecorded declaration-proven `here` connections |
| `export-diagnostics` | — | archive flags, `--anonymized` | Emit allowlist-only, redactor-scrubbed diagnostics JSON to `stdout` |
| `map-layer` | — | `--dir`, `--since` (default `24h` or `all`), `--program` | Emit the sanitized `@cmoniq/cmoniq-map` `Activity` `LayerSnapshot` (runs and current vs older-build errors per part; zero prompts, paths, or session IDs) |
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
| `--since <window>` | Archive commands, `connections` | ISO-8601 timestamp or relative window (`30m`, `24h`, `7d`) | All archive / connection history |
| `--program <name>` | Archive commands | Program subfolder name | All programs |
| `--limit <n>` | Archive commands | Positive integer | `50` |
| `--category <cat>` | `problems` (also `feedback`) | `failure`, `refusal`, or `chatter` | All categories; invalid value refuses with exit `2` |
| `--hide-old-builds` | `problems`, `summary`, `runs` | Boolean | Off; excludes `superseded` older builds while keeping `current` and `unknown` |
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
- **Build identity & freshness:** Reads recorded `build_id` values from archive end lines without inspecting git checkouts; resolves currently installed build stamps (`build-identity.json`) adjacent to executables on `PATH` (falling back to the newest recorded archive `build_id`) to classify each run and problem line as `current`, `superseded`, or `unknown`.
- **Problem categories:** Deterministically classifies every `WARN` and `ERROR` line from its `<program>.<subject>.<outcome>` event name and log level into `failure`, `refusal`, or `chatter`.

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
- **Classification & build freshness:** `classifyProblemCategory`, `classifyTriageStatus`, `classifyRunTriageStatus`, `isProblemCategory`, `resolveInstalledBuild`, `createInstalledBuildResolver`, `classifyBuildFreshness`, `aggregateClusterFreshness`, `PROBLEM_CATEGORIES`, `BUILD_FRESHNESS_STATES`, `TRIAGE_STATUSES`
- **Queries:** `runsResult`, `sessionResult`, `traceResult`, `problemsResult`, `summaryResult`, `filteredLines`
- **Sibling lanes:** `composeSiblingLanes`, `SIBLING_LANES`, `attorneySessionId`, `readInstalledTools`
- **Diagnostics export:** `buildExport`, `anonymizedExport`, `hashId`
- **Activity map layer:** `scanActivityMapLayer`, `buildActivityMapLayer`, `buildUnavailableActivityLayer`, `activityPartLayerState`, `normalizeProgramToMapPart`, `renderActivityMapLayerText`, `resolveRegisteredTracehoundUiUrl`, `ACTIVITY_LAYER_ID`, `ACTIVITY_LAYER_NAME`, `ACTIVITY_LAYER_ENDPOINT`, `DEFAULT_ACTIVITY_WINDOW`, `ALL_ACTIVITY_WINDOW`
- **CLI & skills:** `runCli`, `parseCommandLine`, `installTracehoundSkills`, `checkTracehoundSkills`, `removeTracehoundSkills`, `uninstallTracehound`
- **Pro extension seam:** `DEFAULT_TRACEHOUND_EXTENSION`, `PRO_COMMANDS`, `isProCommand`, `loadTracehoundExtension`

### Optional Pro Extension Seam (`TRACEHOUND_EXTENSION`)

When an optional Pro extension exporting `createTracehoundExtension()` is installed, `tracehound` delegates `diff`, `report`, and `ui` across the extension seam without adding runtime dependencies or nagging to Free Core:

- **Precedence:** explicit argument > `TRACEHOUND_EXTENSION` env var > `@cmoniq-pro/tracehound-pro` > existing absolute `tools["tracehound-pro"].extensionEntry` in `cmoniq-tools.json` > existing entry in `$XDG_DATA_HOME/cmoniq/pro/tracehound-pro/` (`package.json` `main` or `dist/src/index.js`, defaulting to `~/.local/share/cmoniq/pro/tracehound-pro/`).
- **Explicit disable:** set `TRACEHOUND_EXTENSION=""` to skip extension loading (and all fallbacks) even if installed.
- **Failure isolation:** a missing extension leaves Free Core completely silent and refuses Pro commands with exit code `2`; a broken extension logs a `WARNING:` to `stderr`, leaves Free Core unaffected, and exits `1` on Pro commands.

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="quickstart.md">&larr; Back to Quickstart</a> &nbsp;&middot;&nbsp; <a href="../README.md">README</a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
