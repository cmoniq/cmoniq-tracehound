/**
 * Pre-filtering and streaming archive scans: `--program` prunes unrelated program folders before
 * opening them, `--since` prunes files whose mtime precedes the window (with clock-skew margin),
 * multi-byte UTF-8 survives 64 KiB chunk boundaries, and every CLI command matches the in-memory
 * query functions while keeping memory bounded.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { scanArchives } from "../src/archives.js"
import { anonymizedExport } from "../src/diagnostics.js"
import {
  problemsResult,
  runsResult,
  sessionResult,
  summaryResult,
  traceResult,
  type QueryContext,
} from "../src/queries.js"
import {
  JSONL_TRACE,
  TEXT_TRACE,
  writeBuildIdentityArchives,
  writeFixtureArchives,
  writeMixedFormatArchives,
  writeTelemetryArchives,
} from "./fixture/archives.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-stream-"))
const logDir = join(workDir, "logs")

after(() => {
  rmSync(workDir, { recursive: true, force: true })
})

interface CliRun {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

function run(args: readonly string[]): CliRun {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, CMON_LOG_DIR: logDir },
  })
  return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr }
}

function jsonLine(ts: string, level: string, program: string, msg: string, trace: string, session?: string): string {
  return JSON.stringify({
    ts,
    level,
    program,
    pid: 1,
    caller: `${program}:run:1`,
    user: "tester",
    cmon_trace: trace,
    ...(session ? { cmon_session: session } : {}),
    event: `${program}.step`,
    msg,
  })
}

describe("pre-filtering before reading archives", () => {
  it("skips unrelated program folders when --program is given, and still fails without --program", () => {
    const dir = join(workDir, "program-prune")
    const targetDir = join(dir, "target")
    const lockedOtherDir = join(dir, "unrelated")
    mkdirSync(targetDir, { recursive: true })
    mkdirSync(lockedOtherDir, { recursive: true })

    writeFileSync(
      join(targetDir, "20260105_120000_000_target.jsonl"),
      `${jsonLine("2026-01-05T12:00:00.000Z", "INFO", "target", "ok", "01JTARGET1", "host:ses_t")}\n`,
      "utf8",
    )
    writeFileSync(
      join(lockedOtherDir, "20260105_120000_000_unrelated.jsonl"),
      `${jsonLine("2026-01-05T12:00:00.000Z", "ERROR", "unrelated", "boom", "01JOTHER1")}\n`,
      "utf8",
    )
    chmodSync(lockedOtherDir, 0o000)

    try {
      // With --program target, unrelated/ must never be opened or walked.
      const filtered = run(["runs", "--program", "target", "--dir", dir, "--json"])
      assert.equal(filtered.code, 0, `expected exit 0, got ${filtered.code}: ${filtered.stderr}`)
      const parsed = JSON.parse(filtered.stdout) as { total: number; runs: { program: string }[] }
      assert.equal(parsed.total, 1)
      assert.equal(parsed.runs[0].program, "target")

      // Without --program, the unreadable folder must still fail with exit 1 (SRQ-TRH-002).
      const unfiltered = run(["runs", "--dir", dir, "--json"])
      assert.equal(unfiltered.code, 1)
      assert.match(unfiltered.stderr, /unrelated/)
    } finally {
      chmodSync(lockedOtherDir, 0o755)
    }
  })

  it("prunes files whose mtime precedes --since without reading them, while honoring the skew margin", () => {
    const dir = join(workDir, "mtime-prune")
    const progDir = join(dir, "app")
    mkdirSync(progDir, { recursive: true })

    const since = new Date("2026-06-01T12:00:00.000Z")
    // Old mtime (7 days before since) but carries a future-stamped probe line: only skipped if mtime pruning runs.
    const oldFile = join(progDir, "20260520_100000_000_app.jsonl")
    writeFileSync(
      oldFile,
      `${jsonLine("2026-06-01T13:00:00.000Z", "ERROR", "app", "stale-file-probe", "01JOLD")}\n`,
      "utf8",
    )
    const oldTime = new Date("2026-05-25T10:00:00.000Z")
    utimesSync(oldFile, oldTime, oldTime)

    // File mtime 500ms before since (inside the 1s skew margin) must NOT be pruned.
    const edgeFile = join(progDir, "20260601_115959_500_app.jsonl")
    writeFileSync(
      edgeFile,
      `${jsonLine("2026-06-01T12:00:00.000Z", "WARN", "app", "edge-kept", "01JEDGE")}\n`,
      "utf8",
    )
    const edgeTime = new Date(since.getTime() - 500)
    utimesSync(edgeFile, edgeTime, edgeTime)

    // Recent file with both an old line and a new line: file is read and line-level --since filters accurately.
    const freshFile = join(progDir, "20260601_120500_000_app.jsonl")
    writeFileSync(
      freshFile,
      [
        jsonLine("2026-06-01T11:00:00.000Z", "ERROR", "app", "too-old-line", "01JFRESH"),
        jsonLine("2026-06-01T12:05:00.000Z", "ERROR", "app", "fresh-kept", "01JFRESH"),
        "",
      ].join("\n"),
      "utf8",
    )
    const freshTime = new Date("2026-06-01T12:05:00.000Z")
    utimesSync(freshFile, freshTime, freshTime)

    const result = run(["problems", "--since", since.toISOString(), "--dir", dir, "--json"])
    assert.equal(result.code, 0, result.stderr)
    const parsed = JSON.parse(result.stdout) as { total: number; lines: { message: string }[] }
    assert.deepEqual(
      parsed.lines.map((line) => line.message),
      ["fresh-kept", "edge-kept"],
    )
    assert.equal(parsed.total, 2)
  })
})

describe("streaming chunk safety and query parity", () => {
  it("preserves multi-byte UTF-8 characters split across a 64 KiB chunk boundary", () => {
    const dir = join(workDir, "utf8-boundary")
    const progDir = join(dir, "utf8app")
    mkdirSync(progDir, { recursive: true })

    // Pad with enough lines to cross 65536 bytes right through multi-byte emoji and umlaut text.
    const lines: string[] = []
    for (let i = 0; i < 650; i += 1) {
      lines.push(
        jsonLine(
          `2026-02-01T12:00:${String(Math.floor(i / 60)).padStart(2, "0")}.${String(i % 60).padStart(3, "0")}Z`,
          i === 640 ? "WARN" : "INFO",
          "utf8app",
          `line-${i}-äöüß€🚀-${"x".repeat(40)}`,
          "01JUTF8",
        ),
      )
    }
    writeFileSync(join(progDir, "20260201_120000_000_utf8app.jsonl"), `${lines.join("\n")}\n`, "utf8")

    const result = run(["trace", "01JUTF8", "--limit", "700", "--dir", dir, "--json"])
    assert.equal(result.code, 0, result.stderr)
    const parsed = JSON.parse(result.stdout) as { total: number; lines: { message: string }[] }
    assert.equal(parsed.total, 650)
    for (const line of parsed.lines) {
      assert.equal(line.message.includes("\uFFFD"), false, `corrupted UTF-8 in ${line.message}`)
      assert.match(line.message, /äöüß€🚀/)
    }
  })

  it("matches in-memory query results across all six commands and normalizes warning/critical levels", () => {
    const fixtures = writeFixtureArchives(join(workDir, "parity-basic"))
    const buildFixtures = writeBuildIdentityArchives(join(workDir, "parity-build"))
    const mixedFixtures = writeMixedFormatArchives(join(workDir, "parity-mixed"))
    const telemetryFixtures = writeTelemetryArchives(join(workDir, "parity-telemetry"))

    // Verify full parity against in-memory queries on fixture archives.
    const scan = scanArchives(fixtures)
    const ctx = (overrides: Partial<QueryContext> = {}): QueryContext => ({
      root: fixtures,
      lines: scan.lines,
      since: null,
      program: null,
      limit: 50,
      ...overrides,
    })

    assert.deepEqual(JSON.parse(run(["runs", "--dir", fixtures, "--json"]).stdout), runsResult(ctx()))
    assert.deepEqual(
      JSON.parse(run(["runs", "--limit", "1", "--dir", fixtures, "--json"]).stdout),
      runsResult(ctx({ limit: 1 })),
    )
    assert.deepEqual(
      JSON.parse(run(["session", "ses_one", "--dir", fixtures, "--json"]).stdout),
      sessionResult(ctx(), "ses_one"),
    )
    assert.deepEqual(
      JSON.parse(run(["trace", TEXT_TRACE, "--dir", fixtures, "--json"]).stdout),
      traceResult(ctx(), TEXT_TRACE),
    )
    assert.deepEqual(
      JSON.parse(run(["trace", JSONL_TRACE, "--dir", fixtures, "--json"]).stdout),
      traceResult(ctx(), JSONL_TRACE),
    )
    assert.deepEqual(
      JSON.parse(run(["problems", "--limit", "2", "--dir", fixtures, "--json"]).stdout),
      problemsResult(ctx({ limit: 2 })),
    )
    assert.deepEqual(
      JSON.parse(run(["summary", "--dir", fixtures, "--json"]).stdout),
      summaryResult(ctx()),
    )

    // Verify build_ids parity on build-identity archives (including truncated problems limit).
    const buildScan = scanArchives(buildFixtures)
    const buildCtx: QueryContext = {
      root: buildFixtures,
      lines: buildScan.lines,
      since: null,
      program: null,
      limit: 50,
    }
    assert.deepEqual(
      JSON.parse(run(["runs", "--dir", buildFixtures, "--json"]).stdout),
      runsResult(buildCtx),
    )
    assert.deepEqual(
      JSON.parse(run(["session", "ses_build", "--dir", buildFixtures, "--json"]).stdout),
      sessionResult(buildCtx, "ses_build"),
    )

    // Verify mixed-format ordering parity.
    const mixedScan = scanArchives(mixedFixtures)
    assert.deepEqual(
      JSON.parse(run(["runs", "--dir", mixedFixtures, "--json"]).stdout),
      runsResult({ root: mixedFixtures, lines: mixedScan.lines, since: null, program: null, limit: 50 }),
    )

    // Verify export-diagnostics parity.
    const teleScan = scanArchives(telemetryFixtures)
    assert.deepEqual(
      JSON.parse(run(["export-diagnostics", "--anonymized", "--dir", telemetryFixtures, "--json"]).stdout),
      anonymizedExport(teleScan.lines, 50),
    )

    // Verify case-insensitive warning/critical JSONL lines are not dropped by the problems pre-filter.
    const levelDir = join(workDir, "parity-levels")
    mkdirSync(join(levelDir, "lvl"), { recursive: true })
    writeFileSync(
      join(levelDir, "lvl", "20260106_120000_000_lvl.jsonl"),
      [
        jsonLine("2026-01-06T12:00:00.000Z", "warning", "lvl", "lower-warn", "01JLVL"),
        jsonLine("2026-01-06T12:00:01.000Z", "critical", "lvl", "lower-crit", "01JLVL"),
        jsonLine("2026-01-06T12:00:02.000Z", "info", "lvl", "lower-info", "01JLVL"),
        "",
      ].join("\n"),
      "utf8",
    )
    const lvlRes = JSON.parse(run(["problems", "--dir", levelDir, "--json"]).stdout) as {
      total: number
      lines: { level: string; message: string }[]
    }
    assert.equal(lvlRes.total, 2)
    assert.deepEqual(
      lvlRes.lines.map((l) => `${l.level}:${l.message}`),
      ["ERROR:lower-crit", "WARN:lower-warn"],
    )
  })

  it("streams a ~16 MiB multi-archive tree within a 64 MiB V8 heap limit", () => {
    const dir = join(workDir, "heap-bound")
    const noisyDir = join(dir, "noisy")
    const targetDir = join(dir, "target")
    mkdirSync(noisyDir, { recursive: true })
    mkdirSync(targetDir, { recursive: true })

    // Write ~16 MiB across noisy/ (would exceed 64 MiB V8 heap if loaded into ArchiveLine[]).
    const infoLine = `${jsonLine("2026-03-01T10:00:00.000Z", "INFO", "noisy", "x".repeat(160), "01JNOISE")}\n`
    const chunk = infoLine.repeat(2000)
    for (let f = 0; f < 30; f += 1) {
      const warn = `${jsonLine(`2026-03-01T10:${String(f).padStart(2, "0")}:59.000Z`, "WARN", "noisy", `warn-${f}`, "01JNOISE")}\n`
      writeFileSync(join(noisyDir, `20260301_10${String(f).padStart(2, "0")}00_000_noisy.jsonl`), chunk + warn, "utf8")
    }
    writeFileSync(
      join(targetDir, "20260301_110000_000_target.jsonl"),
      `${jsonLine("2026-03-01T11:00:00.000Z", "ERROR", "target", "needle-hit", "01JNEEDLE")}\n`,
      "utf8",
    )

    const runTight = (args: readonly string[]): CliRun => {
      const result = spawnSync(process.execPath, ["--max-old-space-size=64", CLI, ...args], {
        encoding: "utf8",
        env: { ...process.env, CMON_LOG_DIR: logDir },
      })
      return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr }
    }

    const traceHit = runTight(["trace", "01JNEEDLE", "--dir", dir, "--json"])
    assert.equal(traceHit.code, 0, traceHit.stderr)
    assert.equal((JSON.parse(traceHit.stdout) as { total: number }).total, 1)

    const problems = runTight(["problems", "--limit", "5", "--dir", dir, "--json"])
    assert.equal(problems.code, 0, problems.stderr)
    const probData = JSON.parse(problems.stdout) as { total: number; count: number; lines: { message: string }[] }
    assert.equal(probData.total, 31)
    assert.equal(probData.count, 5)
    assert.equal(probData.lines[0].message, "needle-hit")

    const summary = runTight(["summary", "--dir", dir, "--json"])
    assert.equal(summary.code, 0, summary.stderr)
    const sumData = JSON.parse(summary.stdout) as { totals: { runs: number; lines: number; warnings: number; errors: number } }
    assert.equal(sumData.totals.runs, 31)
    assert.equal(sumData.totals.lines, 30 * 2001 + 1)
    assert.equal(sumData.totals.warnings, 30)
    assert.equal(sumData.totals.errors, 1)
  })
})
