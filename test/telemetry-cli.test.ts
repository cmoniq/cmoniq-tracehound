import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import {
  cmoniqToolsPath,
  readCmoniqToolsRegistry,
  readUsageState,
  resolveTelemetryConfig,
  telemetryUsageStatePath,
  type TelemetryFetch,
} from "@cmoniq/cmoniq-config"
import { doctorTracehound, initTracehound, updateTracehound } from "../src/lifecycle.js"
import { pushTracehoundRizzplay, uninstallTracehound } from "../src/skills.js"
import {
  maybeDispatchTracehoundDailyPulse,
  maybeDispatchTracehoundUninstallPulse,
  recordTracehoundUsage,
  runTracehoundFeedbackCommand,
  runTracehoundTelemetryCommand,
} from "../src/telemetry.js"

function captureStdout(fn: () => number | Promise<number>): Promise<{ code: number; stdout: string }> {
  let stdout = ""
  const orig = process.stdout.write.bind(process.stdout)
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
    return true
  }) as typeof process.stdout.write
  return Promise.resolve()
    .then(fn)
    .then((code) => ({ code, stdout }))
    .finally(() => {
      process.stdout.write = orig
    })
}

test("tracehound pushFunction (SRQ-TRH-007) and telemetry/feedback CLI (SRQ-TRH-008)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tracehound-telemetry-"))
  const env: NodeJS.ProcessEnv = {
    HOME: dir,
    XDG_CONFIG_HOME: join(dir, ".config"),
    XDG_STATE_HOME: join(dir, ".local", "state"),
    XDG_CACHE_HOME: join(dir, ".cache"),
  }
  try {
    initTracehound({ env, yes: true })
    const entry = readCmoniqToolsRegistry(cmoniqToolsPath(env)).tools.tracehound
    assert.equal(entry?.pushFunction?.push, "pushTracehoundRizzplay")
    assert.ok(entry?.pushFunction?.entry.endsWith("/dist/src/skills.js"))

    const pushed = pushTracehoundRizzplay({ env })
    assert.ok(pushed.files.length >= 1)

    updateTracehound({ env })
    assert.equal(readCmoniqToolsRegistry(cmoniqToolsPath(env)).tools.tracehound?.pushFunction?.push, "pushTracehoundRizzplay")

    const docBefore = doctorTracehound({ env })
    assert.deepEqual(docBefore.telemetry, { dailyPulse: false, checkIns: true })

    let hits = 0
    const fetchImpl: TelemetryFetch = async () => {
      hits += 1
      return new Response(JSON.stringify({ ok: true, recorded: true }), { status: 201 })
    }
    assert.equal((await maybeDispatchTracehoundDailyPulse({ env, fetchImpl })).sent, false)
    assert.equal((await maybeDispatchTracehoundUninstallPulse({ env, fetchImpl })).sent, false)
    assert.equal(hits, 0)

    const preview = await captureStdout(() => runTracehoundTelemetryCommand(["preview", "--json"], { env }))
    assert.equal(preview.code, 0)
    assert.ok(JSON.parse(preview.stdout).tools.tracehound)

    assert.equal((await captureStdout(() => runTracehoundTelemetryCommand(["enable", "--json"], { env }))).code, 0)
    assert.equal(doctorTracehound({ env }).telemetry.dailyPulse, true)

    assert.equal((await maybeDispatchTracehoundDailyPulse({ env, now: "2026-12-23T12:00:00Z", fetchImpl })).sent, true)
    assert.equal(hits, 1)

    recordTracehoundUsage({ env, now: "2026-12-23T12:00:00Z", runs: 4, errors: 0 })
    assert.equal(readUsageState(telemetryUsageStatePath(env)).days["2026-12-23"]?.runs, 4)

    const email = ["logs", "example.com"].join("@")
    const dry = await captureStdout(() =>
      runTracehoundFeedbackCommand(
        ["--origin", "agent_assisted", "--category", "cli_error", "--summary", `Trace ${email}`, "--json"],
        { env, fetchImpl },
      ),
    )
    assert.equal(dry.code, 0)
    assert.equal(hits, 1)
    assert.equal(JSON.parse(dry.stdout).payload.summary.includes(email), false)

    const sent = await captureStdout(() =>
      runTracehoundFeedbackCommand(["--rating", "5", "--category", "praise", "--summary", "Clear", "--send", "--json"], { env, fetchImpl }),
    )
    assert.equal(sent.code, 0)
    assert.equal(hits, 2)

    assert.equal((await maybeDispatchTracehoundUninstallPulse({ env, now: "2026-12-23T14:00:00Z", fetchImpl })).sent, true)
    assert.equal(hits, 3)

    uninstallTracehound({ env, purge: true })
    assert.equal(resolveTelemetryConfig(readCmoniqToolsRegistry(cmoniqToolsPath(env))).installId, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
