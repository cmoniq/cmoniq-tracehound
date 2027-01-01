/**
 * The anonymized export: the counts, the timings, the deltas of the tokens and of the bytes, the
 * cache, the cuts, the names of the programs and the hashes of the ids - and nothing else.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { runCli } from "../src/cli.js"
import { TELEMETRY_SECRETS, writeTelemetryArchives } from "./fixture/archives.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-export-"))
const archives = writeTelemetryArchives(join(workDir, "archives"))

after(() => {
  rmSync(workDir, { recursive: true, force: true })
})

interface CliRun {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

/**
 * The doors of a run: `none` leaves the machine alone, `network` closes every network door of
 * the process, and `redactor` closes the same doors and makes the redactor of the family fail.
 */
type Doors = "none" | "network" | "redactor"

async function run(args: readonly string[], doors: Doors = "none"): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, CMON_LOG_DIR: join(workDir, "logs") }
  if (doors !== "none") {
    env["TRACEHOUND_TEST_DOORS"] = doors
    env["NODE_OPTIONS"] = `--import ${resolve(HERE, "fixture", "offline.js")}`
    const result = spawnSync(process.execPath, [CLI, ...args], {
      encoding: "utf8",
      env,
    })
    return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr }
  }
  const origOut = process.stdout.write.bind(process.stdout)
  const origErr = process.stderr.write.bind(process.stderr)
  let stdout = ""
  let stderr = ""
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
    return true
  }) as typeof process.stdout.write
  process.stderr.write = ((chunk: string | Uint8Array): boolean => {
    stderr += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8")
    return true
  }) as typeof process.stderr.write
  try {
    const code = await runCli(args, env)
    return { code, stdout, stderr }
  } finally {
    process.stdout.write = origOut
    process.stderr.write = origErr
  }
}

interface Export {
  command: string
  anonymized: boolean
  redacted: boolean
  counts: {
    programs: number
    runs: number
    lines: number
    errors: number
    warnings: number
    sessions: number
    traces: number
  }
  timings: { duration_ms: number; max_duration_ms: number; mean_duration_ms: number; measured: number }
  tokens: { in: number; out: number; total: number }
  bytes: { in: number; out: number; total: number }
  cache: { read_tokens: number; write_tokens: number; hits: number; writes: number }
  cuts: { total: number; deferred: number }
  programs: { program: string; lines: number; errors: number; warnings: number }[]
  sessions: { id: string; lines: number }[]
  traces: { id: string; lines: number }[]
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}

describe("the anonymized export", () => {
  it("carries the counts, the timings, the deltas, the cache and the cuts", async () => {
    const result = await run(["export-diagnostics", "--anonymized", "--dir", archives, "--json"])
    assert.equal(result.code, 0)

    const parsed = JSON.parse(result.stdout) as Export
    assert.equal(parsed.command, "export-diagnostics")
    assert.equal(parsed.anonymized, true)
    assert.equal(parsed.redacted, true)

    assert.deepEqual(parsed.counts, {
      programs: 2,
      runs: 2,
      lines: 3,
      errors: 1,
      warnings: 1,
      sessions: 1,
      traces: 1,
    })

    assert.equal(parsed.timings.duration_ms, 84939 + 1200 + 500)
    assert.equal(parsed.timings.max_duration_ms, 84939)
    assert.equal(parsed.timings.mean_duration_ms, Math.round((84939 + 1200 + 500) / 3))
    assert.equal(parsed.timings.measured, 3)

    assert.equal(parsed.tokens.in, 24569 + 1 + 100)
    assert.equal(parsed.tokens.out, 19928 + 2 + 200)
    assert.equal(parsed.tokens.total, parsed.tokens.in + parsed.tokens.out)

    assert.equal(parsed.bytes.in, 101430 + 10 + 2048)
    assert.equal(parsed.bytes.out, 2688181 + 20 + 4096)
    assert.equal(parsed.bytes.total, parsed.bytes.in + parsed.bytes.out)

    assert.equal(parsed.cache.read_tokens, 624128)
    assert.equal(parsed.cache.write_tokens, 128 + 512)
    assert.equal(parsed.cache.hits, 1)
    assert.equal(parsed.cache.writes, 2)

    assert.equal(parsed.cuts.total, 576 + 1 + 3)
    assert.equal(parsed.cuts.deferred, 291 + 0 + 1)

    assert.deepEqual(
      parsed.programs.map((program) => program.program),
      ["gateway", "office"],
    )
  })

  it("names the sessions and the traces by the hash of their id", async () => {
    const result = await run(["export-diagnostics", "--anonymized", "--dir", archives, "--json"])
    assert.equal(result.code, 0)

    const parsed = JSON.parse(result.stdout) as Export
    assert.equal(parsed.sessions.length, 1)
    assert.equal(parsed.sessions[0].id, sha256("dev-box:ses_telemetry"))
    assert.equal(parsed.traces.length, 1)
    assert.equal(parsed.traces[0].id, sha256("01JTRACETELE"))

    assert.equal(result.stdout.includes("dev-box:ses_telemetry"), false)
    assert.equal(result.stdout.includes("01JTRACETELE"), false)
  })

  it("carries no code, no path, no prompt and no hostname (WF-TRH-02)", async () => {
    const result = await run(["export-diagnostics", "--anonymized", "--dir", archives, "--json"])
    assert.equal(result.code, 0)

    for (const secret of TELEMETRY_SECRETS) {
      assert.equal(result.stdout.includes(secret), false, `the export holds "${secret}"`)
    }
    // The folder of the archives is a path of the machine: it stays out of the export.
    assert.equal(result.stdout.includes(archives), false)
    assert.equal(result.stdout.includes('"dir"'), false)
  })

  it("goes through the redactor of the family", async () => {
    const redactedRoot = join(workDir, "redacted")
    mkdirSync(join(redactedRoot, "dev@example.com"), { recursive: true })
    writeFileSync(
      join(redactedRoot, "dev@example.com", "20260102_120000_000_dev.jsonl"),
      `${JSON.stringify({
        ts: "2026-01-02T12:00:00.000Z",
        level: "INFO",
        program: "dev@example.com",
        pid: 4242,
        caller: "dev:run:1",
        user: "tester",
        cmon_trace: "01JTRACEREDACT",
        event: "dev.run.started",
        msg: "the run started",
        fields: { duration_ms: 10 },
      })}\n`,
      "utf8",
    )

    const result = await run(["export-diagnostics", "--anonymized", "--dir", redactedRoot, "--json"])
    assert.equal(result.code, 0)
    // The redactor of the family catches the name of the program, the allowlist lets it through.
    assert.match(result.stdout, /\[REDACTED\]/)
    assert.equal(result.stdout.includes("dev@example.com"), false)
  })

  it("refuses the export without the flag that makes it anonymized (WF-TRH-02)", async () => {
    const result = await run(["export-diagnostics", "--dir", archives, "--json"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /--anonymized/)
  })

  it("refuses the flag of the export on a command that has no export", async () => {
    const result = await run(["summary", "--dir", archives, "--anonymized"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"--anonymized"/)
  })

  it("filters the export by the window of --since", async () => {
    const result = await run([
      "export-diagnostics",
      "--anonymized",
      "--dir",
      archives,
      "--since",
      "2026-01-02T10:00:01Z",
      "--json",
    ])
    assert.equal(result.code, 0)

    // The line of the gateway at 10:00:00 falls out of the window, the office line at 11:00 stays.
    const parsed = JSON.parse(result.stdout) as Export
    assert.equal(parsed.counts.lines, 2)
    assert.equal(parsed.counts.programs, 2)
    assert.equal(parsed.counts.errors, 1)
    assert.equal(parsed.counts.warnings, 1)
    assert.equal(parsed.tokens.in, 1 + 100)
    assert.equal(parsed.timings.duration_ms, 1200 + 500)
    assert.equal(parsed.timings.measured, 2)
  })

  it("writes the export as JSON on stdout and exits with 0 while every network door is closed", async () => {
    const result = await run(["export-diagnostics", "--anonymized", "--dir", archives, "--json"], "network")
    assert.equal(result.code, 0)

    // The doors of the network are closed for the whole run: a call that slipped into the export
    // would have failed the run.
    const parsed = JSON.parse(result.stdout) as Export
    assert.equal(parsed.command, "export-diagnostics")
    assert.equal(parsed.anonymized, true)
    assert.equal(parsed.redacted, true)
    assert.equal(parsed.counts.lines, 3)
  })

  it("skips CLI telemetry dispatch during export-diagnostics even when telemetry is opted in (SRQ-TRH-005)", () => {
    const configHome = join(workDir, "optin-config")
    const stateHome = join(workDir, "optin-state")
    mkdirSync(join(configHome, "cmoniq"), { recursive: true })
    mkdirSync(join(stateHome, "cmoniq"), { recursive: true })
    writeFileSync(
      join(configHome, "cmoniq", "telemetry.json"),
      JSON.stringify({
        schemaVersion: 1,
        installId: "inst-test-export",
        dailyPulse: true,
        checkIns: true,
      }),
      "utf8",
    )
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_CONFIG_HOME: configHome,
      XDG_STATE_HOME: stateHome,
      CMON_LOG_DIR: join(workDir, "logs"),
      TRACEHOUND_TEST_DOORS: "network",
      NODE_OPTIONS: `--import ${resolve(HERE, "fixture", "offline.js")}`,
    }
    const result = spawnSync(
      process.execPath,
      [CLI, "export-diagnostics", "--anonymized", "--dir", archives, "--json"],
      { encoding: "utf8", env },
    )
    assert.equal(result.status, 0, result.stderr)
    const parsed = JSON.parse(result.stdout) as Export
    assert.equal(parsed.command, "export-diagnostics")
  })

  it("writes no export and reports the failure when the redactor of the family fails (WF-TRH-02)", async () => {
    const result = await run(["export-diagnostics", "--anonymized", "--dir", archives, "--json"], "redactor")
    assert.notEqual(result.code, 0)
    assert.equal(result.stdout.trim(), "")
    assert.match(result.stderr, /^ERROR:/m)
    assert.match(result.stderr, /redactor/)
  })
})
