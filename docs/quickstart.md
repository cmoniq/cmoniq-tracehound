<!-- generated: public-kit.docs-breadcrumb -->
<p align="left">
  <img src="../assets/icon.svg" alt="tracehound" width="28" height="28" align="absmiddle" />
  &nbsp;&nbsp;
  <a href="../README.md">README</a> &nbsp;/&nbsp; <strong>Quickstart</strong> &nbsp;/&nbsp; <a href="reference.md">Technical Reference</a> &nbsp;/&nbsp; <a href="../llms.txt"><code>llms.txt</code></a>
</p>
<!-- /generated -->

# tracehound Quickstart

Inspect `cmon-logging` archives, correlate sibling-tool state read-only, and generate zero-PII diagnostic exports in under five minutes.

---

## Why tracehound

When a coding-agent run warns or fails, grepping mixed `.log` and `.jsonl` files by hand mixes timestamp formats, duplicates rolling `<program>_csummary.log` lines, and misses state recorded by sibling tools.

**tracehound** gives both humans and coding agents one strictly read-only CLI over local archives:

- **Zero side effects** — never writes to an archive folder or opens another tool's database.
- **Uniform `--json` output** — structured results go to `stdout`, refusals and diagnostics go to `stderr`.
- **Cross-tool correlation** — `--siblings` queries installed Cmoniq tools read-only with explicit `ok` / `failed` / `skipped` status.
- **Inspectable zero-PII export** — `export-diagnostics --anonymized` writes allowlist-only numbers and SHA-256 IDs to `stdout` without making any network call.

---

## 5-Minute Install

Requires **Node.js >= 22**.

```bash
# 1. Install globally and initialize skills + tools registry entry
npm install -g @cmoniq/cmoniq-tracehound
tracehound init --yes

# 2. Verify archive readability, registry entry, and installed skills
tracehound doctor --json

# 3. Inspect archive totals and recent problems on this machine
tracehound summary --json
tracehound runs --since 24h --limit 20 --json
tracehound problems --since 24h --json
```

---

## Copy-Paste Agent Prompt

Paste this prompt into your coding agent so it installs `tracehound` and adopts its read-only archive workflow:

```text
Install @cmoniq/cmoniq-tracehound globally (`npm install -g @cmoniq/cmoniq-tracehound`).
Run `tracehound summary --json` to confirm it can read local cmon-logging archives.
Run `tracehound install-skill --dry-run` first to preview IDE skill installation, then run `tracehound install-skill` and `tracehound check-skill`.
When investigating tool warnings or session failures on this machine, use `tracehound problems`, `tracehound runs`, and `tracehound session <id> --siblings --json` instead of grepping raw log files.
```

---

## Core Recipes

### Inspect a failing session with sibling lanes

```bash
tracehound session ses_abc123 --siblings --json
```

`tracehound` merges archive entries for `ses_abc123` oldest first and queries installed candidate sibling tools (`rattorney`, `squirrelevant`, `reqcoon`, `quotapus`) read-only under a 5-second timeout.

### Filter a single program or time window

```bash
tracehound runs --program rattorney --since 7d --limit 10 --json
tracehound problems --program squirrelevant --since 30m --json
tracehound trace 01JTRACE0001 --siblings --json
```

### Produce an inspectable zero-PII diagnostics export

```bash
tracehound export-diagnostics --anonymized --since 7d --json
```

The command requires `--anonymized` explicitly (omitting it exits `2`). Output contains only aggregate counts, timings, token/byte/cache/cut sums, program names, and unsalted SHA-256 hashes of session and trace IDs, scrubbed through `@cmoniq/cmoniq-redactor`.

### Point at a custom archive directory

```bash
tracehound summary --dir /path/to/cmon-logging --json
```

### Clean Uninstall

```bash
# 1. Remove the installed IDE skills and unregister tracehound from cmoniq-tools.json
tracehound uninstall

# 2. Uninstall the global CLI package
npm uninstall -g @cmoniq/cmoniq-tracehound
```

Your existing `cmon-logging` archives stay untouched on disk. `tracehound` keeps no configuration of its own, so `tracehound uninstall --purge` removes nothing beyond the same wiring. Pass `tracehound uninstall --dry-run` to preview what would be removed without changing any files.

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="reference.md"><strong>Next: Technical Reference &rarr;</strong></a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
