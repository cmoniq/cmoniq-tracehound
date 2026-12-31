/**
 * Activity map layer (`tracehound map-layer`) unit, CLI, count-parity, clean-environment,
 * and zero-PII privacy tests (Step 9 of `shared-map`, task `t-bf8ede`).
 */
import assert from "node:assert/strict"
import { execFile, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { after, describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import { parseLogLine } from "@cmoniq/cmoniq-logging"
import type { LayerSnapshot } from "@cmoniq/cmoniq-map"
import {
  ACTIVITY_LAYER_ID,
  ACTIVITY_LAYER_NAME,
  activityPartLayerState,
  buildActivityMapLayer,
  buildUnavailableActivityLayer,
  normalizeProgramToMapPart,
  scanActivityMapLayer,
} from "../src/index.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-activity-layer-"))
const logDir = join(workDir, "logs")

after(() => {
  rmSync(workDir, { recursive: true, force: true })
})

interface CliRun {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

function runCliProc(
  args: readonly string[],
  envOverrides: Record<string, string | undefined> = {},
): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, CMON_LOG_DIR: logDir }
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) delete env[key]
    else env[key] = value
  }
  return new Promise((resolveRun) => {
    execFile(process.execPath, [CLI, ...args], { encoding: "utf8", env }, (err, stdout, stderr) => {
      const code =
        err && typeof (err as NodeJS.ErrnoException & { code?: number | string }).code === "number"
          ? (err as unknown as { code: number }).code
          : err
            ? 1
            : 0
      resolveRun({ code, stdout: stdout ?? "", stderr: stderr ?? "" })
    })
  })
}

function createFakeInstalledTool(binDir: string, pkgDir: string, name: string, identity: string, identitySince: string): void {
  const distSrc = join(pkgDir, name, "dist", "src")
  mkdirSync(distSrc, { recursive: true })
  const script = join(distSrc, "cli.js")
  writeFileSync(script, "#!/usr/bin/env node\n", "utf8")
  chmodSync(script, 0o755)
  writeFileSync(
    join(distSrc, "build-identity.json"),
    JSON.stringify({ identity, builtAt: identitySince, identitySince }),
    "utf8",
  )
  symlinkSync(script, join(binDir, name))
}

/**
 * Independent raw log counter walking an archive folder without calling tracehound's layer
 * builder, used to prove exact run and error count parity for the same time window.
 */
function countRawArchiveWindow(
  archiveRoot: string,
  programFolder: string,
  sinceMs: number,
): { readonly runs: number; readonly errors: number } {
  const dir = join(archiveRoot, programFolder)
  let runs = 0
  let errors = 0
  for (const entry of readdirSync(dir)) {
    if (/_csummary(\.\d+)?\.log$/.test(entry)) continue
    if (!entry.endsWith(".log") && !entry.endsWith(".jsonl")) continue
    const raw = readFileSync(join(dir, entry), "utf8")
    let keptLines = 0
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue
      const parsed = parseLogLine(line)
      if (!parsed) continue
      const t = new Date(parsed.timestamp).getTime()
      if (Number.isNaN(t) || t < sinceMs) continue
      keptLines += 1
      if (parsed.level === "ERROR") errors += 1
    }
    if (keptLines > 0) runs += 1
  }
  return { runs, errors }
}

describe("activity map layer — count parity and build provenance (t-bf8ede)", () => {
  it("matches raw archive runs and errors for the same window and separates older-build from current-build errors", async () => {
    const fixtureRoot = join(workDir, "parity-fixture")
    const archivesDir = join(fixtureRoot, "archives")
    const binDir = join(fixtureRoot, "bin")
    const pkgsDir = join(fixtureRoot, "pkgs")
    mkdirSync(binDir, { recursive: true })
    mkdirSync(join(archivesDir, "quotapus"), { recursive: true })
    mkdirSync(join(archivesDir, "quotapus-pro"), { recursive: true })
    mkdirSync(join(archivesDir, "reqcoon"), { recursive: true })
    mkdirSync(join(archivesDir, "wotter"), { recursive: true })
    mkdirSync(join(archivesDir, "gamma"), { recursive: true })

    const nowMs = Date.now()
    const iso = (offsetMinutes: number) => new Date(nowMs + offsetMinutes * 60_000).toISOString()
    const textTs = (offsetMinutes: number) => iso(offsetMinutes).replace("T", " ").replace("Z", "+00:00")
    const windowStartIso = iso(-180) // 3h ago
    const windowStartMs = Date.parse(windowStartIso)

    // Installed stamps: quotapus switched to cur-q-2 60 minutes ago; reqcoon on cur-r-2 60 minutes ago.
    createFakeInstalledTool(binDir, pkgsDir, "quotapus", "cur-q-2", iso(-60))
    createFakeInstalledTool(binDir, pkgsDir, "quotapus-pro", "cur-qp-2", iso(-60))
    createFakeInstalledTool(binDir, pkgsDir, "reqcoon", "cur-r-2", iso(-60))
    createFakeInstalledTool(binDir, pkgsDir, "wotter", "cur-w-1", iso(-240))

    // 1. quotapus: 1 run BEFORE window (excluded), 2 old-build runs with 3 ERRORs, 2 current-build clean runs,
    //    1 session archive straddling identitySince (1 old-build ERROR before -60m), plus 1 summary duplicate (ignored).
    writeFileSync(
      join(archivesDir, "quotapus", "20260101_000000_000_quotapus_ERROR.log"),
      [
        `${textTs(-300)} | ERROR    | quotapus.api | tester | stale outside window | event=quotapus.poll.failed | cmon_trace=01TQ0`,
        `${textTs(-299)} | INFO     | cmon-logging | tester | the run finished | event=quotapus.run.finished build_id=old-q-1 | cmon_trace=01TQ0`,
      ].join("\n") + "\n",
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "quotapus", "20261230_100000_000_quotapus_ERROR.log"),
      [
        `${textTs(-120)} | ERROR    | quotapus.api | tester | old failure 1 | event=quotapus.poll.failed | cmon_trace=01TQ1`,
        `${textTs(-119)} | ERROR    | quotapus.api | tester | old failure 2 | event=quotapus.poll.failed | cmon_trace=01TQ1`,
        `${textTs(-118)} | INFO     | cmon-logging | tester | the run finished | event=quotapus.run.finished build_id=old-q-1 | cmon_trace=01TQ1`,
      ].join("\n") + "\n",
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "quotapus", "20261230_101500_000_quotapus_ERROR.jsonl"),
      [
        JSON.stringify({ ts: iso(-90), level: "ERROR", program: "quotapus", pid: 1, caller: "quotapus:1", user: "tester", cmon_trace: "01TQ2", event: "quotapus.sync.failed", msg: "old failure 3" }),
        JSON.stringify({ ts: iso(-89), level: "WARN", program: "quotapus", pid: 1, caller: "quotapus:1", user: "tester", cmon_trace: "01TQ2", event: "quotapus.sync.slow", msg: "slow poll" }),
        JSON.stringify({ ts: iso(-88), level: "INFO", program: "quotapus", pid: 1, caller: "quotapus:1", user: "tester", cmon_trace: "01TQ2", event: "quotapus.run.finished", msg: "done", fields: { build_id: "old-q-1" } }),
      ].join("\n") + "\n",
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "quotapus", "session_box__ses_old_err.log"),
      `${textTs(-75)} | ERROR    | quotapus.sess | tester | old session err | event=quotapus.session.failed | cmon_trace=01TQ3\n`,
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "quotapus", "20261230_110000_000_quotapus.log"),
      [
        `${textTs(-30)} | INFO     | quotapus.api | tester | healthy current run 1 | event=quotapus.poll.ok | cmon_trace=01TQ4`,
        `${textTs(-29)} | INFO     | cmon-logging | tester | the run finished | event=quotapus.run.finished build_id=cur-q-2 | cmon_trace=01TQ4`,
      ].join("\n") + "\n",
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "quotapus", "20261230_113000_000_quotapus.log"),
      [
        `${textTs(-10)} | INFO     | quotapus.api | tester | healthy current run 2 | event=quotapus.poll.ok | cmon_trace=01TQ5`,
        `${textTs(-9)} | INFO     | cmon-logging | tester | the run finished | event=quotapus.run.finished build_id=cur-q-2 | cmon_trace=01TQ5`,
      ].join("\n") + "\n",
      "utf8",
    )
    // Summary file must be ignored so lines/errors are never double-counted.
    writeFileSync(
      join(archivesDir, "quotapus", "quotapus_csummary.log"),
      `${textTs(-10)} | ERROR    | quotapus.api | tester | duplicate summary line | event=quotapus.poll.failed | cmon_trace=01TQ9\n`,
      "utf8",
    )
    // Pro package archive collapses onto canonical part `quotapus` (1 more run, 1 more old-build error -> 6 runs, 5 old-build errors total).
    writeFileSync(
      join(archivesDir, "quotapus-pro", "20261230_102000_000_quotapus-pro_ERROR.log"),
      [
        `${textTs(-80)} | ERROR    | quotapus-pro.ui | tester | pro old err | event=quotapus.pro.failed | cmon_trace=01TQP1`,
        `${textTs(-79)} | INFO     | cmon-logging | tester | the run finished | event=quotapus-pro.run.finished build_id=old-qp-1 | cmon_trace=01TQP1`,
      ].join("\n") + "\n",
      "utf8",
    )

    // 2. reqcoon: mixed 2 current-build ERRORs + 1 older-build ERROR across 2 runs -> state "failed"
    writeFileSync(
      join(archivesDir, "reqcoon", "20261230_100000_000_reqcoon_ERROR.log"),
      [
        `${textTs(-100)} | ERROR    | reqcoon.eval | tester | old req err | event=reqcoon.eval.failed | cmon_trace=01TR1`,
        `${textTs(-99)} | INFO     | cmon-logging | tester | the run finished | event=reqcoon.run.finished build_id=old-r-1 | cmon_trace=01TR1`,
      ].join("\n") + "\n",
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "reqcoon", "20261230_114000_000_reqcoon_ERROR.log"),
      [
        `${textTs(-15)} | ERROR    | reqcoon.eval | tester | cur req err 1 | event=reqcoon.eval.failed | cmon_trace=01TR2`,
        `${textTs(-14)} | ERROR    | reqcoon.eval | tester | cur req err 2 | event=reqcoon.eval.failed | cmon_trace=01TR2`,
        `${textTs(-13)} | INFO     | cmon-logging | tester | the run finished | event=reqcoon.run.finished build_id=cur-r-2 | cmon_trace=01TR2`,
      ].join("\n") + "\n",
      "utf8",
    )

    // 3. wotter: 2 healthy runs, 0 errors, 1 warning -> state "ok"
    writeFileSync(
      join(archivesDir, "wotter", "20261230_112000_000_wotter.log"),
      [
        `${textTs(-25)} | WARN     | wotter.lock | tester | lock busy | event=wotter.update.locked | cmon_trace=01TW1`,
        `${textTs(-24)} | INFO     | cmon-logging | tester | the run finished | event=wotter.run.finished build_id=cur-w-1 | cmon_trace=01TW1`,
      ].join("\n") + "\n",
      "utf8",
    )
    writeFileSync(
      join(archivesDir, "wotter", "20261230_114500_000_wotter.log"),
      [
        `${textTs(-5)} | INFO     | wotter.health | tester | all current | event=wotter.health.ok | cmon_trace=01TW2`,
        `${textTs(-4)} | INFO     | cmon-logging | tester | the run finished | event=wotter.run.finished build_id=cur-w-1 | cmon_trace=01TW2`,
      ].join("\n") + "\n",
      "utf8",
    )

    // 4. gamma: unstamped tool without build_id -> unknown build error -> state "failed"
    writeFileSync(
      join(archivesDir, "gamma", "20261230_115000_000_gamma_ERROR.log"),
      `${textTs(-2)} | ERROR    | gamma.run | tester | unstamped crash | event=gamma.run.failed | cmon_trace=01TG1\n`,
      "utf8",
    )

    // Independent raw counts from disk for the exact same window
    const rawQuotapus = countRawArchiveWindow(archivesDir, "quotapus", windowStartMs)
    const rawQuotapusPro = countRawArchiveWindow(archivesDir, "quotapus-pro", windowStartMs)
    const rawReqcoon = countRawArchiveWindow(archivesDir, "reqcoon", windowStartMs)
    const rawWotter = countRawArchiveWindow(archivesDir, "wotter", windowStartMs)
    assert.deepEqual(rawQuotapus, { runs: 5, errors: 4 })
    assert.deepEqual(rawQuotapusPro, { runs: 1, errors: 1 })
    assert.deepEqual(rawReqcoon, { runs: 2, errors: 3 })
    assert.deepEqual(rawWotter, { runs: 2, errors: 0 })

    // Run CLI map-layer
    const cliEnv = {
      PATH: binDir,
      XDG_STATE_HOME: join(fixtureRoot, "xdg-state"),
      TRACEHOUND_EXTENSION: "",
      CMONIQ_TOOLS_FILE: join(fixtureRoot, "absent-tools.json"),
    }
    const res = await runCliProc(
      ["map-layer", "--dir", archivesDir, "--since", windowStartIso, "--json"],
      cliEnv,
    )
    assert.equal(res.code, 0, res.stderr)
    const snapshot = JSON.parse(res.stdout) as LayerSnapshot
    assert.equal(snapshot.id, ACTIVITY_LAYER_ID)
    assert.equal(snapshot.name, ACTIVITY_LAYER_NAME)
    assert.equal(snapshot.status, "ready")

    // Verify exact part consolidation and counts via both CLI snapshot and library scan
    const scanned = scanActivityMapLayer(archivesDir, {
      since: new Date(windowStartMs),
      windowLabel: "3h",
      env: { ...process.env, PATH: binDir, XDG_STATE_HOME: join(fixtureRoot, "xdg-state") },
    })
    assert.equal(scanned.ok, true)
    if (!scanned.ok) return

    const qCounts = scanned.parts.find((p) => p.part === "quotapus")
    assert.deepEqual(qCounts, {
      part: "quotapus",
      runs: rawQuotapus.runs + rawQuotapusPro.runs,
      errors: rawQuotapus.errors + rawQuotapusPro.errors,
      currentErrors: 0,
      oldBuildErrors: 5,
      unknownBuildErrors: 0,
      warnings: 1,
    })

    const rCounts = scanned.parts.find((p) => p.part === "reqcoon")
    assert.deepEqual(rCounts, {
      part: "reqcoon",
      runs: rawReqcoon.runs,
      errors: rawReqcoon.errors,
      currentErrors: 2,
      oldBuildErrors: 1,
      unknownBuildErrors: 0,
      warnings: 0,
    })

    const wCounts = scanned.parts.find((p) => p.part === "wotter")
    assert.deepEqual(wCounts, {
      part: "wotter",
      runs: rawWotter.runs,
      errors: 0,
      currentErrors: 0,
      oldBuildErrors: 0,
      unknownBuildErrors: 0,
      warnings: 1,
    })

    // Verify snapshot entries distinguish older-build vs current-build errors
    const qEntry = snapshot.entries.find((e) => e.part === "quotapus")
    assert.ok(qEntry, "expected quotapus entry")
    assert.equal(qEntry.state, "attention")
    assert.match(qEntry.text, /6 runs, 5 errors/)
    assert.match(qEntry.text, /all 5 from older build/)
    assert.equal(qEntry.link, undefined, "no tracehound-pro link when tracehound-pro is absent")
    assert.ok(qEntry.details?.some((d) => d.label === "Current build errors" && d.text === "0 errors" && d.state === "ok"))
    assert.ok(qEntry.details?.some((d) => d.label === "Older build errors" && d.text === "5 errors (superseded)" && d.state === "attention"))

    const rEntry = snapshot.entries.find((e) => e.part === "reqcoon")
    assert.ok(rEntry, "expected reqcoon entry")
    assert.equal(rEntry.state, "failed")
    assert.match(rEntry.text, /2 runs, 3 errors/)
    assert.match(rEntry.text, /2 current build, 1 older build/)
    assert.ok(rEntry.details?.some((d) => d.label === "Current build errors" && d.text === "2 errors" && d.state === "failed"))
    assert.ok(rEntry.details?.some((d) => d.label === "Older build errors" && d.text === "1 error (superseded)" && d.state === "attention"))

    const wEntry = snapshot.entries.find((e) => e.part === "wotter")
    assert.ok(wEntry, "expected wotter entry")
    assert.equal(wEntry.state, "ok")
    assert.match(wEntry.text, /2 runs, 0 errors/)

    const gEntry = snapshot.entries.find((e) => e.part === "gamma")
    assert.ok(gEntry, "expected gamma entry")
    assert.equal(gEntry.state, "failed")
    assert.match(gEntry.text, /1 run, 1 error/)
    assert.match(gEntry.text, /1 unknown build/)
  })

  it("normalizes Pro packages and aliases onto canonical map parts and derives honest states", () => {
    assert.equal(normalizeProgramToMapPart("quotapus-pro"), "quotapus")
    assert.equal(normalizeProgramToMapPart("tracehound-pro"), "tracehound")
    assert.equal(normalizeProgramToMapPart("tracehound-ui"), "tracehound")
    assert.equal(normalizeProgramToMapPart("cmon-logging"), "logs")
    assert.equal(normalizeProgramToMapPart("custom-service"), "custom-service")

    assert.equal(
      activityPartLayerState({ part: "a", runs: 5, errors: 0, currentErrors: 0, oldBuildErrors: 0, unknownBuildErrors: 0, warnings: 2 }),
      "ok",
    )
    assert.equal(
      activityPartLayerState({ part: "a", runs: 5, errors: 3, currentErrors: 0, oldBuildErrors: 3, unknownBuildErrors: 0, warnings: 0 }),
      "attention",
    )
    assert.equal(
      activityPartLayerState({ part: "a", runs: 5, errors: 1, currentErrors: 1, oldBuildErrors: 0, unknownBuildErrors: 0, warnings: 0 }),
      "failed",
    )
    assert.equal(
      activityPartLayerState({ part: "a", runs: 5, errors: 1, currentErrors: 0, oldBuildErrors: 0, unknownBuildErrors: 1, warnings: 0 }),
      "failed",
    )

    const unavailable = buildUnavailableActivityLayer("Archive directory unreadable")
    assert.equal(unavailable.status, "unavailable")
    assert.deepEqual(unavailable.entries, [])
  })
})

describe("activity map layer — clean environment without tracehound-pro (t-bf8ede)", () => {
  it("supplies the layer by CLI command in a clean environment with zero tracehound-pro, zero network, and zero archive mutation", () => {
    const cleanRoot = join(workDir, "clean-env")
    const archivesDir = join(cleanRoot, "archives")
    const xdgConfig = join(cleanRoot, "xdg-config")
    const xdgData = join(cleanRoot, "xdg-data")
    const xdgState = join(cleanRoot, "xdg-state")
    mkdirSync(join(archivesDir, "wotter"), { recursive: true })
    mkdirSync(join(xdgConfig, "cmoniq"), { recursive: true })
    mkdirSync(join(xdgData, "cmoniq"), { recursive: true })
    mkdirSync(join(xdgState, "cmoniq"), { recursive: true })

    // Even with telemetry opted in, map-layer must make zero network calls.
    writeFileSync(
      join(xdgConfig, "cmoniq", "telemetry.json"),
      JSON.stringify({ schemaVersion: 1, installId: "inst-clean-map", dailyPulse: true, checkIns: true }),
      "utf8",
    )
    const nowIso = new Date().toISOString()
    writeFileSync(
      join(archivesDir, "wotter", "20261230_120000_000_wotter.jsonl"),
      `${JSON.stringify({ ts: nowIso, level: "INFO", program: "wotter", pid: 7, caller: "wotter:1", user: "tester", cmon_trace: "01CLEAN1", event: "wotter.health.ok", msg: "healthy" })}\n`,
      "utf8",
    )

    const beforeFiles = readdirSync(archivesDir, { recursive: true }).sort()
    const cleanEnv: NodeJS.ProcessEnv = {
      PATH: process.env.PATH ?? "",
      HOME: cleanRoot,
      XDG_CONFIG_HOME: xdgConfig,
      XDG_DATA_HOME: xdgData,
      XDG_STATE_HOME: xdgState,
      CMONIQ_TOOLS_FILE: join(xdgConfig, "cmoniq", "cmoniq-tools.json"),
      CMON_LOG_DIR: archivesDir,
      TRACEHOUND_EXTENSION: "@cmoniq-pro/not-installed-fixture",
      TRACEHOUND_TEST_DOORS: "network",
      NODE_OPTIONS: `--import ${resolve(HERE, "fixture", "offline.js")}`,
    }

    const jsonRes = spawnSync(process.execPath, [CLI, "map-layer", "--json"], {
      encoding: "utf8",
      env: cleanEnv,
    })
    assert.equal(jsonRes.status, 0, jsonRes.stderr)
    assert.doesNotMatch(jsonRes.stderr, /WARNING:|tracehound-pro|Pro extension/i)
    const parsed = JSON.parse(jsonRes.stdout) as LayerSnapshot
    assert.equal(parsed.id, "tracehound")
    assert.equal(parsed.name, "Activity")
    assert.equal(parsed.status, "ready")
    assert.equal(parsed.entries.length, 1)
    assert.equal(parsed.entries[0]?.part, "wotter")
    assert.equal(parsed.entries[0]?.state, "ok")
    assert.equal(parsed.entries[0]?.link, undefined)
    assert.match(parsed.entries[0]?.text ?? "", /1 run, 0 errors in 24h/)

    const textRes = spawnSync(process.execPath, [CLI, "map-layer"], {
      encoding: "utf8",
      env: cleanEnv,
    })
    assert.equal(textRes.status, 0, textRes.stderr)
    assert.match(textRes.stdout, /Activity layer \(ready, 1 part\):/)
    assert.match(textRes.stdout, /\[ok\] wotter: 1 run, 0 errors in 24h/)

    const afterFiles = readdirSync(archivesDir, { recursive: true }).sort()
    assert.deepEqual(afterFiles, beforeFiles, "map-layer must never write files into $CMON_LOG_DIR")
  })
})

describe("activity map layer — privacy (zero prompt, path, or session id) (t-bf8ede)", () => {
  it("emits no prompt, no path, and no session id even when raw logs hold explicit markers for all three", async () => {
    const PROMPT_MARKER = "PROMPT_MARKER_9F2A_REFACTOR_SECRET_PARSER"
    const PATH_MARKER = "/workspace/PATH_MARKER_7C4E/private/secret.ts"
    const DIR_PATH_MARKER = "ARCHIVE_DIR_PATH_MARKER_3B8D"
    const SESSION_MARKER = "SESSION_MARKER_5D1E_ABCD"
    const TRACE_MARKER = "TRACE_MARKER_8A9B_WXYZ"
    const TOKEN_MARKER = ["sk", "marker1234567890abcdef"].join("-")
    const EMAIL_PROGRAM_MARKER = ["dev", "example.com"].join("@")

    const privacyRoot = join(workDir, DIR_PATH_MARKER)
    mkdirSync(join(privacyRoot, "rattorney"), { recursive: true })
    mkdirSync(join(privacyRoot, EMAIL_PROGRAM_MARKER), { recursive: true })

    const ts = new Date().toISOString()
    const tsText = ts.replace("T", " ").replace("Z", "+00:00")
    // Session archive whose filename, message, correlation, and structured fields hold all three markers.
    writeFileSync(
      join(privacyRoot, "rattorney", `session_box__${SESSION_MARKER}.jsonl`),
      [
        JSON.stringify({
          ts,
          level: "ERROR",
          program: "rattorney",
          pid: 99,
          caller: "rattorney:1",
          user: "tester",
          cmon_trace: TRACE_MARKER,
          cmon_session: `box:${SESSION_MARKER}`,
          event: "rattorney.eval.failed",
          msg: `Prompt "${PROMPT_MARKER}" failed at ${PATH_MARKER} for ${SESSION_MARKER} (${TOKEN_MARKER})`,
          fields: {
            prompt: PROMPT_MARKER,
            path: PATH_MARKER,
            session: SESSION_MARKER,
            token: TOKEN_MARKER,
          },
        }),
      ].join("\n") + "\n",
      "utf8",
    )
    // Email-shaped program directory tests the redactor second gate.
    writeFileSync(
      join(privacyRoot, EMAIL_PROGRAM_MARKER, "20261230_120000_000_dev.log"),
      `${tsText} | INFO     | dev:1 | tester | ${PROMPT_MARKER} ${PATH_MARKER} | event=dev.run.ok | cmon_trace=${TRACE_MARKER} | cmon_session=box:${SESSION_MARKER}\n`,
      "utf8",
    )

    const [jsonRes, textRes] = await Promise.all([
      runCliProc(["map-layer", "--dir", privacyRoot, "--since", "all", "--json"], {
        XDG_STATE_HOME: join(workDir, "privacy-xdg-state"),
        TRACEHOUND_EXTENSION: "",
        CMONIQ_TOOLS_FILE: join(workDir, "no-tools.json"),
      }),
      runCliProc(["map-layer", "--dir", privacyRoot, "--since", "all"], {
        XDG_STATE_HOME: join(workDir, "privacy-xdg-state"),
        TRACEHOUND_EXTENSION: "",
        CMONIQ_TOOLS_FILE: join(workDir, "no-tools.json"),
      }),
    ])
    assert.equal(jsonRes.code, 0, jsonRes.stderr)
    assert.equal(textRes.code, 0, textRes.stderr)

    for (const output of [jsonRes.stdout, textRes.stdout]) {
      for (const forbidden of [
        PROMPT_MARKER,
        PATH_MARKER,
        DIR_PATH_MARKER,
        privacyRoot,
        SESSION_MARKER,
        TRACE_MARKER,
        TOKEN_MARKER,
        EMAIL_PROGRAM_MARKER,
      ]) {
        assert.equal(output.includes(forbidden), false, `layer output leaked forbidden marker: ${forbidden}`)
      }
    }

    const parsed = JSON.parse(jsonRes.stdout) as LayerSnapshot
    assert.equal(parsed.status, "ready")
    assert.ok(parsed.entries.some((e) => e.part === "rattorney" && e.text.includes("1 run, 1 error")))
    assert.ok(parsed.entries.some((e) => e.part.includes("[REDACTED]")))
  })

  it("fails closed with exit 1 and empty stdout when the redactor fails", () => {
    const dir = join(workDir, "redactor-fail-archives")
    mkdirSync(join(dir, "wotter"), { recursive: true })
    writeFileSync(
      join(dir, "wotter", "20261230_120000_000_wotter.log"),
      `${new Date().toISOString().replace("T", " ").replace("Z", "+00:00")} | INFO     | wotter:1 | tester | ok | event=wotter.ok | cmon_trace=01RF1\n`,
      "utf8",
    )
    const res = spawnSync(process.execPath, [CLI, "map-layer", "--dir", dir, "--since", "all", "--json"], {
      encoding: "utf8",
      env: {
        ...process.env,
        CMON_LOG_DIR: logDir,
        TRACEHOUND_TEST_DOORS: "redactor",
        NODE_OPTIONS: `--import ${resolve(HERE, "fixture", "offline.js")}`,
      },
    })
    assert.notEqual(res.status, 0)
    assert.equal(res.stdout.trim(), "")
    assert.match(res.stderr, /^ERROR:/m)
    assert.match(res.stderr, /redactor/)
  })
})

describe("activity map layer — CLI contracts and error handling", () => {
  it("supports --help, absent default folder, and refuses bad --since, missing --dir, and disallowed flags", async () => {
    const emptyXdg = join(workDir, "absent-default-xdg")
    const [help, emptyDefault, missingDir, badSince, badFlag] = await Promise.all([
      runCliProc(["map-layer", "--help"]),
      runCliProc(["map-layer", "--json"], { XDG_STATE_HOME: emptyXdg, CMON_LOG_DIR: undefined }),
      runCliProc(["map-layer", "--dir", join(workDir, "does-not-exist"), "--json"]),
      runCliProc(["map-layer", "--since", "nonsense", "--json"]),
      runCliProc(["map-layer", "--limit", "10", "--json"]),
    ])

    assert.equal(help.code, 0)
    assert.match(help.stdout, /Usage: tracehound map-layer \[options\]/)
    assert.match(help.stdout, /default: 24h/)

    assert.equal(emptyDefault.code, 0, emptyDefault.stderr)
    assert.equal(existsSync(join(emptyXdg, "cmon-logging")), false)
    const emptySnap = JSON.parse(emptyDefault.stdout) as LayerSnapshot
    assert.equal(emptySnap.status, "ready")
    assert.deepEqual(emptySnap.entries, [])

    assert.equal(missingDir.code, 2)
    assert.match(missingDir.stderr, /^REFUSED:/m)

    assert.equal(badSince.code, 2)
    assert.match(badSince.stderr, /^REFUSED:/m)

    assert.equal(badFlag.code, 2)
    assert.match(badFlag.stderr, /^REFUSED:/m)
    assert.match(badFlag.stderr, /"--limit"/)
  })

  it("fails with exit 1 on an unreadable archive folder and writes nothing to stdout", async () => {
    const locked = mkdtempSync(join(workDir, "locked-layer-"))
    const sub = join(locked, "lockedprog")
    mkdirSync(sub, { recursive: true })
    writeFileSync(join(sub, "20261230_120000_000_lockedprog.log"), "")
    chmodSync(sub, 0o000)
    try {
      const res = await runCliProc(["map-layer", "--dir", locked, "--since", "all", "--json"])
      assert.equal(res.code, 1)
      assert.equal(res.stdout, "")
      assert.match(res.stderr, /^ERROR:/m)
    } finally {
      chmodSync(sub, 0o755)
    }
  })

  it("omits link when tracehoundUiUrl is absent and emits hash link when provided", () => {
    const counts = [
      { part: "quotapus", runs: 1357, errors: 5, currentErrors: 0, oldBuildErrors: 5, unknownBuildErrors: 0, warnings: 0 },
    ] as const
    const noLink = buildActivityMapLayer(counts, { windowLabel: "24h" })
    assert.equal(noLink.entries[0]?.link, undefined)
    assert.equal(noLink.entries[0]?.text, "1,357 runs, 5 errors in 24h (all 5 from older build)")

    const relativeLink = buildActivityMapLayer(counts, { windowLabel: "24h", tracehoundUiUrl: "" })
    assert.equal(relativeLink.entries[0]?.link, "#view=inbox&program=quotapus")

    const loopbackLink = buildActivityMapLayer(counts, { windowLabel: "24h", tracehoundUiUrl: "http://127.0.0.1:4178/" })
    assert.equal(loopbackLink.entries[0]?.link, "http://127.0.0.1:4178/#view=inbox&program=quotapus")
  })
})

describe("activity map layer — runtime connection edge liveness (t-e49c18)", () => {
  it("projects recorded mapped edges as ok, silent here edges as attention, and unmapped calls as count-only details without leaking URLs", () => {
    const dir = join(workDir, "edge-liveness-fixture")
    const archivesDir = join(dir, "archives")
    const connDir = join(dir, "connections")
    mkdirSync(join(archivesDir, "wotter"), { recursive: true })
    mkdirSync(connDir, { recursive: true })

    const nowIso = new Date().toISOString()
    writeFileSync(
      join(archivesDir, "wotter", "20261230_120000_000_wotter.jsonl"),
      `${JSON.stringify({ ts: nowIso, level: "INFO", program: "wotter", pid: 1, caller: "wotter:1", user: "tester", cmon_trace: "01LIVE1", event: "wotter.health.ok", msg: "healthy" })}\n`,
      "utf8",
    )

    const writeConn = (from: string, to: string, type: string, at: string) => {
      const name = [from, to, type].map(encodeURIComponent).join(",")
      writeFileSync(join(connDir, `${name}.json`), JSON.stringify({ from, to, type, at }), "utf8")
    }
    const UNMAPPED_SECRET_URL = "http://192.0.2.77:9999/private-secret-path"
    writeConn("rattorney", "reqcoon", "cli", nowIso)
    writeConn("quotapus-pro", "rattorney", "cli", nowIso)
    writeConn("wotter", UNMAPPED_SECRET_URL, "http", nowIso)

    const outcome = scanActivityMapLayer(archivesDir, {
      since: new Date(Date.now() - 3600_000),
      windowLabel: "1h",
      connectionsDir: connDir,
      connectionData: {
        installedTools: ["wotter", "rattorney", "reqcoon", "quotapus"],
        machineAddresses: ["127.0.0.1", "::1"],
        env: {},
        extension: { state: "absent", map: null },
        readFile: () => ({ state: "missing" }),
      },
    })

    assert.equal(outcome.ok, true)
    if (!outcome.ok) return
    const serialized = JSON.stringify(outcome.layer)
    assert.equal(serialized.includes(UNMAPPED_SECRET_URL), false, "unmapped raw URL must never appear in Activity layer")
    assert.equal(serialized.includes("private-secret-path"), false)

    const connections = outcome.layer.connections ?? []
    const recordedRatReq = connections.find((c) => c.from === "rattorney" && c.to === "reqcoon" && c.type === "cli")
    assert.ok(recordedRatReq, "recorded mapped edge must appear in connections[]")
    assert.equal(recordedRatReq.state, "ok")
    assert.match(recordedRatReq.text, /^Recorded in 1h \(last /)

    const recordedProNorm = connections.find((c) => c.from === "quotapus" && c.to === "rattorney" && c.type === "cli")
    assert.ok(recordedProNorm, "Pro-package recorded edge must normalize onto canonical map part")
    assert.equal(recordedProNorm.state, "ok")

    const silentWotRat = connections.find((c) => c.from === "wotter" && c.to === "rattorney" && c.type === "cli")
    assert.ok(silentWotRat, "silent declaration-proven here edge must appear in connections[]")
    assert.equal(silentWotRat.state, "attention")
    assert.equal(silentWotRat.text, "No recorded calls in 1h (here)")

    const wotterEntry = outcome.layer.entries.find((e) => e.part === "wotter")
    assert.ok(wotterEntry)
    assert.equal(wotterEntry.state, "attention", "unmapped runtime call upgrades healthy part to attention")
    assert.ok(
      wotterEntry.details?.some(
        (d) => d.label === "Unmapped connections" && d.text === "1 unmapped connection recorded in 1h" && d.state === "attention",
      ),
    )
  })
})
