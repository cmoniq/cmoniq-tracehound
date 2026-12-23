<!-- generated: public-kit.readme-header -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/lockup-light.svg" />
    <img src="./assets/lockup-light.svg" alt="tracehound by Cmoniq — Read-only unified session & cross-tool trace inspector" width="704" height="110" />
  </picture>
</p>

<p align="center"><strong>Follow every agent run, session, warning, and sibling-tool timeline from one read-only CLI — and export zero-PII diagnostics without ever mutating a log or store.</strong></p>

<p align="center">
  <img src="./assets/badges.svg" alt="Apache-2.0 · Node.js >= 22 · Read-Only CLI · Zero-PII Export" width="592" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@cmoniq/cmoniq-tracehound"><img src="https://img.shields.io/npm/v/%40cmoniq%2Fcmoniq-tracehound?style=flat-square&amp;color=0EB39C&amp;label=npm" alt="npm version" /></a>
  &nbsp;
  <a href="https://github.com/cmoniq/cmoniq-tracehound/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/cmoniq/cmoniq-tracehound/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status" /></a>
</p>

<p align="center">
  <a href="docs/quickstart.md"><strong>Quickstart</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="docs/reference.md"><strong>Technical Reference</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="llms.txt"><strong><code>llms.txt</code> (For Agents)</strong></a>
</p>
<!-- /generated -->

---

**tracehound** (`@cmoniq/cmoniq-tracehound`) is the read-only agent-first CLI and TypeScript library for inspecting `cmon-logging` archives (`.log` and `.jsonl`). It correlates runs, sessions, traces, warnings, and optional sibling-tool JSON lanes without mutating any archive or opening another tool's database — and builds allowlist-only, zero-PII diagnostic exports.

<!-- generated: public-kit.readme-glance -->
- **Why** — Unified text and JSONL inspection · Strictly read-only with build provenance · Optional read-only sibling lanes · Allowlist-only zero-PII diagnostics → [more](#why-tracehound)
- **Better with** — <img src="./assets/companions/rattorney.svg" alt="" width="20" height="20" align="absmiddle" /> rattorney · <img src="./assets/companions/squirrelevant.svg" alt="" width="20" height="20" align="absmiddle" /> squirrelevant · <img src="./assets/companions/rizzstructions.svg" alt="" width="20" height="20" align="absmiddle" /> rizzstructions → [gains](#better-with-cmoniq)
- **Start** — `npm install -g @cmoniq/cmoniq-tracehound` then `tracehound summary --json` → [Get Started](#get-started)
- **Surface** — `tracehound runs` · `tracehound session <id>` · `tracehound trace <id>` · `tracehound problems` · `tracehound summary` · `tracehound export-diagnostics --anonymized` · `tracehound install-skill` / `check-skill` / `remove-skill` · `tracehound uninstall` → [Interface Surface](#interface-surface)
<!-- /generated -->

<!-- diagram-spec: ./assets/architecture.json -->
<p align="center">
  <img src="./assets/architecture.svg" alt="cmon-logging Archives and Optional Sibling Lanes -> tracehound Read-Only Inspector -> Session Timeline and Zero-PII Diagnostics" width="840" />
</p>

```text
WITHOUT tracehound — grepping mixed .log and .jsonl files by hand across tools:
  grep -rn ses_abc ~/.local/state/cmon-logging -> mixed timestamp formats, summary duplicates, no sibling state

WITH tracehound — one read-only timeline across archives and installed Cmoniq tools:
  1. runs / problems      orders text + JSONL archives by epoch moment, skipping *_csummary.log duplicates
  2. session / trace      chronological view of one session or trace with build_id provenance
  3. --siblings           queries installed tools read-only (5s timeout) without opening their stores
  4. export-diagnostics   allowlist-only counts/timings/tokens + SHA-256 IDs + redactor second gate
```

<p align="center"><sub><em>Read-only archive inspection, sibling-lane correlation, and allowlist-only diagnostic export.</em></sub></p>

## Why tracehound

- **Unified text and JSONL inspection** — reads both `.log` and `.jsonl` archives via `@cmoniq/cmoniq-logging`'s `parseLogLine`, ordering by epoch moment and skipping `<program>_csummary.log` duplicates.
- **Strictly read-only with build provenance** — never creates, edits, or deletes any archive or sibling store, and surfaces recorded `build_id` identities without guessing from the checkout.
- **Optional read-only sibling lanes** — `session` and `trace` with `--siblings` query installed Cmoniq tools under a 5-second timeout and explicitly report `ok`, `failed`, or `skipped` per tool.
- **Allowlist-only zero-PII diagnostics** — `export-diagnostics --anonymized` extracts only numeric counts, timings, token/byte/cache/cut totals, and unsalted SHA-256 hashes, then runs `@cmoniq/cmoniq-redactor` as a second gate with zero network calls.

<!-- generated: public-kit.readme-companions -->
## Better with Cmoniq

tracehound runs on its own. Each tool below adds a gain when it runs next to it.

<details>
<summary><img src="./assets/companions/rattorney.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ rattorney</strong> — Correlate request contracts, readings, and validations alongside log archives in one read-only session query.</summary>

When you pass --siblings to tracehound session, tracehound invokes rattorney request status read-only under a 5-second timeout and attaches its JSON lane without opening rattorney's database.

```bash
npm install -g @cmoniq/cmoniq-rattorney
rattorney init --yes
```

→ [github.com/cmoniq/cmoniq-rattorney](https://github.com/cmoniq/cmoniq-rattorney)

</details>

<details>
<summary><img src="./assets/companions/squirrelevant.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ squirrelevant</strong> — Inspect proxy health, cache hits, and pruning telemetry alongside every agent session.</summary>

tracehound reads squirrelevant's cmon-logging archives, aggregates cache and cut metrics in export-diagnostics --anonymized, and queries squirrelevant doctor --json as a read-only sibling lane.

```bash
npm install -g @cmoniq/cmoniq-squirrelevant
squirrelevant init --yes
```

→ [github.com/cmoniq/cmoniq-squirrelevant](https://github.com/cmoniq/cmoniq-squirrelevant)

</details>

<details>
<summary><img src="./assets/companions/rizzstructions.svg" alt="" width="20" height="20" align="absmiddle" />&nbsp; <strong>+ rizzstructions</strong> — Deliver tracehound's agent skill automatically as a compiled rizzplay without standalone skill duplication.</summary>

tracehound compiles its rizzdeck into rizzplay/tracehound.json via @cmoniq/cmoniq-rizzler, so rizzstructions serves use-tracehound with full/brief/nudge pacing while tracehound install-skill skips managed IDEs.

```bash
npm install -g @cmoniq/cmoniq-rizzstructions
rizzstructions init --yes
```

→ [github.com/cmoniq/cmoniq-rizzstructions](https://github.com/cmoniq/cmoniq-rizzstructions)

</details>

<sub>All Cmoniq tools: <a href="https://cmoniq.eu">cmoniq.eu</a></sub>
<!-- /generated -->

## Get Started

Requires **Node.js >= 22**. Runs 100% locally against your existing `cmon-logging` archives (`$CMON_LOG_DIR`, `$XDG_STATE_HOME/cmon-logging`, or `~/.local/state/cmon-logging`).

```bash
npm install -g @cmoniq/cmoniq-tracehound           # 1. Install the read-only CLI
tracehound summary --json                          # 2. Check counts per program and level
tracehound problems --since 24h --json             # 3. Inspect recent WARN and ERROR lines
tracehound install-skill                           # 4. Install the use-tracehound skill for your IDEs
```

> [!TIP]
> Ready to correlate a failing session across tools or inspect an anonymized diagnostics export? See the **[5-Minute Quickstart](docs/quickstart.md)** for a copy-paste agent prompt and core recipes.

## Interface Surface

| Command | Purpose |
| :--- | :--- |
| `tracehound runs` | List archive runs ordered newest first by epoch moment |
| `tracehound session <id>` | Show lines for one session oldest first (`--siblings` adds sibling lanes) |
| `tracehound trace <id>` | Show lines for one trace oldest first (`--siblings` adds sibling lanes) |
| `tracehound problems` | Show `WARN` and `ERROR` lines ordered newest first |
| `tracehound summary` | Aggregate runs, lines, levels, errors, warnings, and time bounds per program |
| `tracehound export-diagnostics --anonymized` | Emit allowlist-only anonymized metrics JSON to stdout (no network calls) |
| `tracehound install-skill` / `check-skill` / `remove-skill` | Install, verify, or remove the compiled `use-tracehound` and `install-tracehound` IDE skills |
| `tracehound uninstall` | Remove the installed IDE skills of tracehound and unregister `tracehound` from `cmoniq-tools.json` |

<!-- generated: public-kit.readme-footer -->
## Documentation

| Document | What's Inside |
| :--- | :--- |
| **[Quickstart Guide](docs/quickstart.md)** | 5-minute install, copy-paste agent setup prompt, archive queries, sibling lanes, anonymized export, and IDE skill setup |
| **[Technical Reference](docs/reference.md)** | Complete CLI commands and flags, exit codes, JSON output schemas, sibling-lane protocol, allowlist-only export schema, and TypeScript API |
| **[`llms.txt`](llms.txt)** | Compact machine-friendly entry point for coding agents |

## License

> [!NOTE]
> Licensed under **Apache License 2.0 (`Apache-2.0`)** — free, local, open source software running on your machine.

---

<p align="center">
  <img src="./assets/cmoniq-wordmark.svg" alt="Cmoniq" height="24" />
  <br />
  <sub>Part of the <strong>Cmoniq</strong> modular AI-engineering toolset &middot; <code>@cmoniq/cmoniq-tracehound</code></sub>
</p>
<!-- /generated -->
