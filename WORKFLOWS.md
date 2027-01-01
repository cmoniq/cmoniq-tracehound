# tracehound — Workflows

The jobs of an agent with the read-only `tracehound` CLI.

---

## `WF-TRH-01` — Find out why something failed

- **Kind:** `agent`
- **Traces to:** `UC-TRH-001`, `SRQ-TRH-003`, `SRQ-TRH-004`, `SRQ-TRH-017`
- **Actor & surfaces:** Coding agent · `tracehound` CLI
- **Trigger:** A tool, a hook or a session failed
- **Interaction budget:** `4` calls
- **Success criterion:** The agent names the failing line, its build and what led to it
- **Proof:** `test/tracehound-cli.test.ts` (`WF-TRH-01`), `test/tracehound-classification.test.ts` (`WF-TRH-01`), `test/tracehound-siblings.test.ts` (`WF-TRH-01`)
- **Connections:** `logs -> tracehound (file)`, `tracehound -> rattorney (cli)`, `tracehound -> squirrelevant (cli)`, `tracehound -> reqcoon (cli)`, `tracehound -> quotapus (cli)`

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | `tracehound` CLI | Run `tracehound summary --since 24h --hide-old-builds --json` | The tools with failures | Step 2 |
| 2 | `tracehound` CLI | Run `tracehound problems --since 24h --category failure --hide-old-builds --json` | The failing lines with their trace and session | Step 3 |
| 3 | `tracehound` CLI | Run `tracehound trace <trace> --json` | The lines of one call, the oldest first | Step 4 or Done |
| 4 *(opt)* | `tracehound` CLI | Run `tracehound session <id> --siblings --json` with the whole id, without the part before its `:` | What came before in every tool, and what the sibling tools know | Done |

- **Recovery & edge branches:**
  - **`count` is smaller than `total`:** the newest lines are cut off → raise `--limit` and repeat the step.
  - **No line matches the id:** exit code `1` names the id and the filters → copy the whole id from Step 2, or drop the filter.
  - **`total` is `0` with `--siblings`:** the archives do not know the id, a sibling tool may → read the lanes, or rejoin Step 2.
  - **A sibling tool fails or takes too long:** its lane says `failed` with the reason → continue without it.
  - **An archive folder cannot be read:** exit code `1` and no partial answer → repair the access, rejoin Step 1.

---

## `WF-TRH-02` — Share the numbers of a machine without private data

- **Kind:** `agent`
- **Traces to:** `UC-TRH-003`, `SRQ-TRH-005`
- **Actor & surfaces:** Coding agent and developer · `tracehound` CLI
- **Trigger:** Someone outside needs diagnostics
- **Interaction budget:** `1` command; `1` yes of the developer
- **Success criterion:** The export holds only counts, timings, program names and hashed ids
- **Proof:** `test/tracehound-export.test.ts` (`WF-TRH-02`) No test covers Steps 2 and 3.

| Step | Surface | Action | State & Output | Next |
|---|---|---|---|---|
| 1 | `tracehound` CLI | Run `tracehound export-diagnostics --anonymized --since 7d --json` | The export on stdout | Step 2 |
| 2 | Reply to the developer | Show the export and wait for the yes | The developer has seen what leaves the machine | Step 3 |
| 3 | Hand-over | Give the export away | Done | Done |

- **Recovery & edge branches:**
  - **`--anonymized` is missing:** exit code `2`, because there is no other export → rejoin Step 1.
  - **The redactor fails:** exit code `1` and no export → share nothing, ends here.
  - **The developer says no:** delete the export → ends here.
