/**
 * The machine of a test run: loaded before every test file (`node --test --import`).
 *
 * The tools registry (`~/.config/cmoniq/cmoniq-tools.json`), XDG config/state/data/cache roots,
 * ambient log directory (`CMON_LOG_DIR`), global off-switch (`CMONIQ_DISABLED`), and optional Pro
 * extension (`TRACEHOUND_EXTENSION`) belong to the person who runs the tests, not to the tests.
 *
 * Isolating XDG roots under a per-process temporary directory and clearing `CMONIQ_TOOLS_FILE`
 * (rather than pinning it to a separate path) guarantees that:
 * - `cmoniqToolsPath(process.env)` resolves to an absent file inside the isolated `XDG_CONFIG_HOME`,
 *   so host registrations such as `tracehound-pro` never inject unexpected `uiLink` fields or
 *   extension entries into tests;
 * - tests that override `XDG_CONFIG_HOME` (for example via `isolatedIdeEnv`) keep their own
 *   registry path instead of inheriting a suite-level `CMONIQ_TOOLS_FILE`; and
 * - tests that pass `CMONIQ_TOOLS_FILE` or `TRACEHOUND_EXTENSION` explicitly still take effect.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/** Ambient host variables cleared before every tracehound test process runs. */
export const MACHINE_ENV = [
  "CMONIQ_TOOLS_FILE",
  "CMON_LOG_DIR",
  "CMONIQ_DISABLED",
] as const

const machine = mkdtempSync(join(tmpdir(), "tracehound-suite-machine-"))

process.env.XDG_CONFIG_HOME = join(machine, "config")
process.env.XDG_STATE_HOME = join(machine, "state")
process.env.XDG_DATA_HOME = join(machine, "data")
process.env.XDG_CACHE_HOME = join(machine, "cache")
process.env.TRACEHOUND_EXTENSION = ""

for (const name of MACHINE_ENV) {
  delete process.env[name]
}

process.on("exit", () => {
  rmSync(machine, { recursive: true, force: true })
})
