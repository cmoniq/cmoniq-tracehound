/**
 * Suite-level environment isolation (`test/suite-setup.ts`).
 *
 * Proves that a tracehound test run isolates XDG roots away from the developer's home directory,
 * disables automatic Pro extension probing (`TRACEHOUND_EXTENSION=""`), and strips ambient host
 * variables (`CMONIQ_TOOLS_FILE`, `CMON_LOG_DIR`, `CMONIQ_DISABLED`) so host registrations such
 * as `tracehound-pro` in `~/.config/cmoniq/cmoniq-tools.json` never inject unexpected `uiLink`
 * fields into test assertions, while explicit env overrides still take effect.
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { promisify } from "node:util"
import { setCmoniqToolUi } from "@cmoniq/cmoniq-config"
import type { RunsResult } from "../src/query-types.js"
import { buildTracehoundUiLink } from "../src/ui-link.js"
import { MACHINE_ENV } from "./suite-setup.js"

const execFileAsync = promisify(execFile)

const SAMPLE_RUNS_RESULT: RunsResult = {
  command: "runs",
  dir: "/tmp/sample-logs",
  since: null,
  program: null,
  count: 0,
  total: 0,
  runs: [],
}

test("the running test process starts with isolated XDG roots and without ambient host variables", () => {
  for (const name of MACHINE_ENV) {
    assert.equal(process.env[name], undefined, `${name} must be cleared before tests run`)
  }
  assert.ok(process.env.XDG_CONFIG_HOME?.startsWith(tmpdir()), "XDG_CONFIG_HOME must point into tmpdir")
  assert.ok(process.env.XDG_STATE_HOME?.startsWith(tmpdir()), "XDG_STATE_HOME must point into tmpdir")
  assert.ok(process.env.XDG_DATA_HOME?.startsWith(tmpdir()), "XDG_DATA_HOME must point into tmpdir")
  assert.ok(process.env.XDG_CACHE_HOME?.startsWith(tmpdir()), "XDG_CACHE_HOME must point into tmpdir")
  assert.equal(process.env.TRACEHOUND_EXTENSION, "")
  assert.equal(buildTracehoundUiLink(SAMPLE_RUNS_RESULT, process.env), undefined)
})

test("suite-setup isolates tracehound tests from a poisoned host cmoniq-tools.json and ambient env", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "tracehound-suite-setup-test-"))
  try {
    const poisonedConfigHome = join(scratch, "host-config")
    const poisonedToolsFile = join(poisonedConfigHome, "cmoniq", "cmoniq-tools.json")
    mkdirSync(join(poisonedConfigHome, "cmoniq"), { recursive: true })
    setCmoniqToolUi(poisonedToolsFile, "tracehound-pro", {
      uiUrl: "http://127.0.0.1:4178/",
      uiLabel: "tracehound Pro",
      uiHealthPath: "/api/health",
    })
    writeFileSync(join(scratch, "poisoned-extension.mjs"), 'throw new Error("should not load")\n', "utf8")

    const poisonedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_CONFIG_HOME: poisonedConfigHome,
      XDG_STATE_HOME: join(scratch, "host-state"),
      XDG_DATA_HOME: join(scratch, "host-data"),
      XDG_CACHE_HOME: join(scratch, "host-cache"),
      CMONIQ_TOOLS_FILE: poisonedToolsFile,
      CMON_LOG_DIR: join(scratch, "host-logs"),
      CMONIQ_DISABLED: "1",
      TRACEHOUND_EXTENSION: join(scratch, "poisoned-extension.mjs"),
    }

    const suiteSetupUrl = new URL("./suite-setup.js", import.meta.url).href
    const uiLinkUrl = new URL("../src/ui-link.js", import.meta.url).href
    const probeOutputPath = join(scratch, "probe-result.json")

    const probeScript = `
      import { writeFileSync } from "node:fs"
      const [probeOutputPath, suiteSetupUrl, uiLinkUrl, sampleJson] = process.argv.slice(1)
      const { MACHINE_ENV } = await import(suiteSetupUrl)
      const { buildTracehoundUiLink } = await import(uiLinkUrl)

      const remainingEnv = MACHINE_ENV.filter((name) => process.env[name] !== undefined)
      const uiLink = buildTracehoundUiLink(JSON.parse(sampleJson), process.env) ?? null

      writeFileSync(
        probeOutputPath,
        JSON.stringify({
          remainingEnv,
          uiLink,
          xdgConfigHome: process.env.XDG_CONFIG_HOME ?? null,
          tracehoundExtension: process.env.TRACEHOUND_EXTENSION ?? null,
        }),
      )
    `

    await execFileAsync(
      process.execPath,
      [
        "--import",
        suiteSetupUrl,
        "--input-type=module",
        "-e",
        probeScript,
        probeOutputPath,
        suiteSetupUrl,
        uiLinkUrl,
        JSON.stringify(SAMPLE_RUNS_RESULT),
      ],
      { env: poisonedEnv, encoding: "utf8" },
    )

    const result = JSON.parse(readFileSync(probeOutputPath, "utf8")) as {
      remainingEnv: string[]
      uiLink: unknown
      xdgConfigHome: string | null
      tracehoundExtension: string | null
    }
    assert.deepEqual(result.remainingEnv, [], "every ambient host variable must be removed")
    assert.equal(result.uiLink, null, "buildTracehoundUiLink must ignore host tracehound-pro registration")
    assert.notEqual(result.xdgConfigHome, poisonedConfigHome, "XDG_CONFIG_HOME must be redirected away from host config")
    assert.ok(result.xdgConfigHome?.startsWith(tmpdir()), "XDG_CONFIG_HOME must point into tmpdir")
    assert.equal(result.tracehoundExtension, "", "TRACEHOUND_EXTENSION must be disabled by default")

    // Explicit env overrides still work for tests that intentionally register tracehound-pro.
    const explicitLink = buildTracehoundUiLink(SAMPLE_RUNS_RESULT, {
      ...process.env,
      CMONIQ_TOOLS_FILE: poisonedToolsFile,
    })
    assert.equal(explicitLink?.tool, "tracehound-pro")
    assert.equal(explicitLink?.url, "http://127.0.0.1:4178/?embed=pane")
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
