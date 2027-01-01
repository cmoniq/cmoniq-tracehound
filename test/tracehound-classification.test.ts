/**
 * Deterministic problem-category (`failure` | `refusal` | `chatter`) and build-freshness
 * (`current` | `superseded` | `unknown`) tests for `tracehound` (`SRQ-TRH-017`).
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { scanArchives } from "../src/archives.js"
import {
  aggregateClusterFreshness,
  classifyBuildFreshness,
  classifyProblemCategory,
  classifyRunTriageStatus,
  classifyTriageStatus,
  resolveInstalledBuild,
} from "../src/classify.js"
import { problemsResult, runsResult, summaryResult } from "../src/queries.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-classify-"))
const archivesDir = join(workDir, "archives")
const fakeBinDir = join(workDir, "bin")
const fakeDistDir = join(workDir, "pkg-alpha", "dist", "src")
const logDir = join(workDir, "logs")

mkdirSync(fakeBinDir, { recursive: true })
mkdirSync(fakeDistDir, { recursive: true })
mkdirSync(join(archivesDir, "alpha"), { recursive: true })
mkdirSync(join(archivesDir, "beta"), { recursive: true })
mkdirSync(join(archivesDir, "gamma"), { recursive: true })

// Fake installed CLI `alpha` on PATH -> symlink to dist/src/cli.js with adjacent build-identity.json
const alphaScript = join(fakeDistDir, "cli.js")
writeFileSync(alphaScript, "#!/usr/bin/env node\n", "utf8")
chmodSync(alphaScript, 0o755)
writeFileSync(
  join(fakeDistDir, "build-identity.json"),
  JSON.stringify({
    identity: "cur1111111111111",
    builtAt: "2026-12-27T12:00:00.000Z",
    identitySince: "2026-12-27T12:00:00.000Z",
  }),
  "utf8",
)
symlinkSync(alphaScript, join(fakeBinDir, "alpha"))

// Archive 1: `alpha` old build (superseded) with real failure + refusal + footer warn
writeFileSync(
  join(archivesDir, "alpha", "20261227_100000_000_alpha_ERROR.log"),
  [
    "2026-12-27 10:00:01.000+00:00 | ERROR    | app.run | operator | crash on old build | event=alpha.call.failed | cmon_trace=01TR000001",
    "2026-12-27 10:00:02.000+00:00 | ERROR    | app.hook | operator | blocked push | event=alpha.hook.refused | cmon_trace=01TR000001",
    "2026-12-27 10:00:03.000+00:00 | WARN     | cmon-logging | operator | the run finished | event=alpha.run.finished outcome=error exit_code=0 build_id=old0000000000000 | cmon_trace=01TR000001",
  ].join("\n") + "\n",
  "utf8",
)

// Archive 2: `alpha` current build with real failure + refusal + operational chatter warn
writeFileSync(
  join(archivesDir, "alpha", "20261227_130000_000_alpha_ERROR.log"),
  [
    "2026-12-27 13:00:01.000+00:00 | ERROR    | app.run | operator | active failure on current build | event=alpha.call.failed | cmon_trace=01TR000002",
    "2026-12-27 13:00:02.000+00:00 | ERROR    | app.mcp | operator | unknown method | event=alpha.call.refused | cmon_trace=01TR000002",
    "2026-12-27 13:00:03.000+00:00 | WARN     | app.lock | operator | lock held | event=alpha.update.locked | cmon_trace=01TR000002",
    "2026-12-27 13:00:04.000+00:00 | INFO     | cmon-logging | operator | the run finished | event=alpha.run.finished outcome=error exit_code=1 build_id=cur1111111111111 | cmon_trace=01TR000002",
  ].join("\n") + "\n",
  "utf8",
)

// Archive 3: `alpha` session archive (no .run.finished -> build_id=unknown) straddling identitySince (12:00:00Z)
writeFileSync(
  join(archivesDir, "alpha", "session_host__ses_straddle.log"),
  [
    "2026-12-27 11:30:00.000+00:00 | WARN     | app.focus | operator | alpha.focus.refused | cmon_trace=01TR000003 cmon_session=host:ses_straddle",
    "2026-12-27 12:30:00.000+00:00 | WARN     | app.derive | operator | fallback used | event=alpha.derive.failed | cmon_trace=01TR000004 cmon_session=host:ses_straddle",
  ].join("\n") + "\n",
  "utf8",
)

// Archive 4 & 5: `beta` (unstamped, not on PATH) — older archive build `beta_v1` superseded by newer clean archive `beta_v2`
writeFileSync(
  join(archivesDir, "beta", "20261227_090000_000_beta_ERROR.log"),
  [
    "2026-12-27 09:00:01.000+00:00 | ERROR    | beta.run | operator | old beta crash | event=beta.sync.failed | cmon_trace=01TR000005",
    "2026-12-27 09:00:02.000+00:00 | INFO     | cmon-logging | operator | the run finished | event=beta.run.finished outcome=error exit_code=1 build_id=beta_v1 | cmon_trace=01TR000005",
  ].join("\n") + "\n",
  "utf8",
)
writeFileSync(
  join(archivesDir, "beta", "20261227_140000_000_beta.log"),
  [
    "2026-12-27 14:00:01.000+00:00 | INFO     | beta.run | operator | healthy newer build | event=beta.sync.ok | cmon_trace=01TR000006",
    "2026-12-27 14:00:02.000+00:00 | INFO     | cmon-logging | operator | the run finished | event=beta.run.finished outcome=ok exit_code=0 build_id=beta_v2 | cmon_trace=01TR000006",
  ].join("\n") + "\n",
  "utf8",
)

// Archive 6: `gamma` (unstamped, no build_id recorded -> unknown freshness; must stay visible under --hide-old-builds)
writeFileSync(
  join(archivesDir, "gamma", "20261227_131500_000_gamma.log"),
  [
    "2026-12-27 13:15:00.000+00:00 | WARN     | adapter | operator | an event of OpenCode was dropped | cmon_trace=01TR000007",
    "2026-12-27 13:15:01.000+00:00 | ERROR    | adapter | operator | untyped error without event | cmon_trace=01TR000007",
  ].join("\n") + "\n",
  "utf8",
)

const testEnv: NodeJS.ProcessEnv = { ...process.env, PATH: fakeBinDir, CMON_LOG_DIR: logDir }

after(() => {
  rmSync(workDir, { recursive: true, force: true })
})

function runCliProc(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolveRun) => {
    execFile(process.execPath, [CLI, ...args], { encoding: "utf8", env: testEnv }, (err, stdout, stderr) => {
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

describe("problem category classification (SRQ-TRH-017)", () => {
  it("classifies refusals, operational chatter, run footers, degraded WARNs, and ERROR failures deterministically", () => {
    assert.equal(classifyProblemCategory({ level: "INFO", event: "a.b.failed", message: "ok" }), null)

    // Refusals
    assert.equal(classifyProblemCategory({ level: "ERROR", event: "rattorney.hook.refused", message: "blocked" }), "refusal")
    assert.equal(classifyProblemCategory({ level: "ERROR", event: "reqcoon.call.refused", message: "unknown" }), "refusal")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "reqoncile.plan.material_refused", message: "missing" }), "refusal")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "taskybara.audit.blocked", message: "blocked" }), "refusal")
    assert.equal(classifyProblemCategory({ level: "ERROR", event: "auth.token.denied", message: "denied" }), "refusal")
    assert.equal(classifyProblemCategory({ level: "WARN", event: null, message: "rattorney.focus.refused" }), "refusal")

    // Chatter
    assert.equal(classifyProblemCategory({ level: "WARN", event: "wotter.run.finished", message: "the run finished" }), "chatter")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "wotter.update.locked", message: "lock held" }), "chatter")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "rattorney.hook.warned", message: "push ok" }), "chatter")
    assert.equal(classifyProblemCategory({ level: "WARN", event: null, message: "an event of OpenCode was dropped" }), "chatter")

    // Failures
    assert.equal(classifyProblemCategory({ level: "ERROR", event: "rizzstructions.call.failed", message: "no answer" }), "failure")
    assert.equal(classifyProblemCategory({ level: "ERROR", event: "wotter.health.degraded", message: "unhealthy" }), "failure")
    assert.equal(classifyProblemCategory({ level: "ERROR", event: null, message: "unhandled exception" }), "failure")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "rizzstructions.derive.failed", message: "unreachable" }), "failure")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "reqoncile.records.fallback", message: "fallback" }), "failure")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "quotapus.call.retry", message: "retrying" }), "failure")
    assert.equal(classifyProblemCategory({ level: "WARN", event: "taskybara.lease.renew_failed", message: "lost" }), "failure")
  })
})

describe("build freshness resolution and classification (SRQ-TRH-017)", () => {
  it("resolves adjacent build-identity.json via PATH symlink and rejects unsafe program names", () => {
    const stamp = resolveInstalledBuild("alpha", testEnv)
    assert.deepEqual(stamp, {
      identity: "cur1111111111111",
      identitySinceMs: Date.parse("2026-12-27T12:00:00.000Z"),
    })
    assert.equal(resolveInstalledBuild("nonexistent-tool", testEnv), null)
    assert.equal(resolveInstalledBuild("../alpha", testEnv), null)
    assert.equal(resolveInstalledBuild("alpha/beta", testEnv), null)
    assert.equal(resolveInstalledBuild("", testEnv), null)
  })

  it("classifies concrete build_ids, unknown session timestamps around identitySince, and unstamped fallback", () => {
    const installed = { identity: "cur111", identitySinceMs: Date.parse("2026-12-27T12:00:00.000Z") }
    assert.equal(classifyBuildFreshness({ buildId: "cur111", time: null, installed }), "current")
    assert.equal(classifyBuildFreshness({ buildId: "old000", time: null, installed }), "superseded")
    assert.equal(
      classifyBuildFreshness({ buildId: "unknown", time: Date.parse("2026-12-27T11:59:59.999Z"), installed }),
      "superseded",
    )
    assert.equal(
      classifyBuildFreshness({ buildId: "unknown", time: Date.parse("2026-12-27T12:00:00.000Z"), installed }),
      "current",
    )
    assert.equal(classifyBuildFreshness({ buildId: "unknown", time: null, installed }), "unknown")

    // Unstamped archive fallback
    assert.equal(
      classifyBuildFreshness({ buildId: "v2", time: null, installed: null, latestArchiveBuildId: "v2" }),
      "current",
    )
    assert.equal(
      classifyBuildFreshness({ buildId: "v1", time: null, installed: null, latestArchiveBuildId: "v2" }),
      "superseded",
    )
    assert.equal(
      classifyBuildFreshness({ buildId: "unknown", time: null, installed: null, latestArchiveBuildId: null }),
      "unknown",
    )

    // Cluster freshness aggregation
    assert.equal(aggregateClusterFreshness(["superseded", "current"]), "current")
    assert.equal(aggregateClusterFreshness(["superseded", "superseded"]), "superseded")
    assert.equal(aggregateClusterFreshness(["superseded", "unknown"]), "unknown")
    assert.equal(aggregateClusterFreshness([]), "unknown")
  })
})

describe("CLI and library integration for --category and --hide-old-builds (SRQ-TRH-017)", () => {
  it("classifies problems, filters by --category and --hide-old-builds, and keeps unknown visible (WF-TRH-01)", async () => {
    const beforeFiles = readdirSync(join(archivesDir, "alpha")).sort()

    const allRes = await runCliProc(["problems", "--dir", archivesDir, "--json"])
    assert.equal(allRes.code, 0, allRes.stderr)
    const all = JSON.parse(allRes.stdout) as {
      total: number
      categories: { failure: number; refusal: number; chatter: number }
      freshness: { current: number; superseded: number; unknown: number }
      lines: { program: string; event: string | null; category: string; build_id: string; build_status: string }[]
    }
    // 3 (alpha old) + 3 (alpha cur) + 2 (alpha session) + 1 (beta old) + 2 (gamma unknown) = 11
    assert.equal(all.total, 11)
    assert.equal(all.categories.failure + all.categories.refusal + all.categories.chatter, all.total)
    assert.equal(all.freshness.current + all.freshness.superseded + all.freshness.unknown, all.total)
    assert.deepEqual(all.categories, { failure: 5, refusal: 3, chatter: 3 })
    assert.deepEqual(all.freshness, { current: 4, superseded: 5, unknown: 2 })

    // --category failure --hide-old-builds -> keeps alpha cur failure, alpha session derive.failed, gamma untyped ERROR
    const filteredRes = await runCliProc([
      "problems",
      "--dir",
      archivesDir,
      "--category",
      "failure",
      "--hide-old-builds",
      "--json",
    ])
    assert.equal(filteredRes.code, 0, filteredRes.stderr)
    const filtered = JSON.parse(filteredRes.stdout) as typeof all
    assert.equal(filtered.total, 3)
    assert.deepEqual(filtered.categories, { failure: 3, refusal: 0, chatter: 0 })
    assert.deepEqual(filtered.freshness, { current: 2, superseded: 0, unknown: 1 })
    assert.ok(filtered.lines.every((l) => l.category === "failure" && l.build_status !== "superseded"))
    assert.ok(filtered.lines.some((l) => l.program === "gamma" && l.build_status === "unknown"))

    // Verify pure library parity with streaming CLI
    const scan = scanArchives(archivesDir)
    const pureFiltered = problemsResult({
      root: archivesDir,
      lines: scan.lines,
      since: null,
      program: null,
      limit: 50,
      category: "failure",
      hideOldBuilds: true,
      env: testEnv,
    })
    assert.equal(pureFiltered.total, filtered.total)
    assert.deepEqual(pureFiltered.categories, filtered.categories)
    assert.deepEqual(pureFiltered.freshness, filtered.freshness)

    // Zero archive mutation
    assert.deepEqual(readdirSync(join(archivesDir, "alpha")).sort(), beforeFiles)
  })

  it("includes category, freshness, and current_build_id in summary and filters runs with --hide-old-builds", async () => {
    const sumAllRes = await runCliProc(["summary", "--dir", archivesDir, "--json"])
    assert.equal(sumAllRes.code, 0, sumAllRes.stderr)
    const sumAll = JSON.parse(sumAllRes.stdout) as {
      programs: {
        program: string
        current_build_id: string | null
        triage_status: string
        categories: { failure: number; refusal: number; chatter: number }
        freshness: { current: number; superseded: number; unknown: number }
      }[]
      totals: {
        runs: number
        categories: { failure: number; refusal: number; chatter: number }
        freshness: { current: number; superseded: number; unknown: number }
      }
    }
    assert.equal(sumAll.totals.runs, 6)
    assert.deepEqual(sumAll.totals.categories, { failure: 5, refusal: 3, chatter: 3 })
    assert.deepEqual(sumAll.totals.freshness, { current: 4, superseded: 5, unknown: 2 })
    const alphaProg = sumAll.programs.find((p) => p.program === "alpha")
    const betaProg = sumAll.programs.find((p) => p.program === "beta")
    const gammaProg = sumAll.programs.find((p) => p.program === "gamma")
    assert.equal(alphaProg?.current_build_id, "cur1111111111111")
    assert.equal(alphaProg?.triage_status, "ACTIVE_FAILURE")
    assert.equal(betaProg?.current_build_id, "beta_v2")
    assert.equal(betaProg?.triage_status, "OLD_BUILD_ONLY")
    assert.equal(gammaProg?.current_build_id, null)
    assert.equal(gammaProg?.triage_status, "ACTIVE_FAILURE")

    const sumCurRes = await runCliProc(["summary", "--dir", archivesDir, "--hide-old-builds", "--json"])
    assert.equal(sumCurRes.code, 0, sumCurRes.stderr)
    const sumCur = JSON.parse(sumCurRes.stdout) as typeof sumAll
    // Excludes alpha old run and beta old run (4 surviving runs)
    assert.equal(sumCur.totals.runs, 4)
    assert.equal(sumCur.totals.freshness.superseded, 0)
    assert.deepEqual(sumCur.totals.freshness, { current: 4, superseded: 0, unknown: 2 })
    assert.equal(sumCur.programs.find((p) => p.program === "beta")?.triage_status, "HEALTHY")

    const runsCurRes = await runCliProc(["runs", "--dir", archivesDir, "--hide-old-builds", "--json"])
    assert.equal(runsCurRes.code, 0, runsCurRes.stderr)
    const runsCur = JSON.parse(runsCurRes.stdout) as {
      total: number
      runs: { program: string; build_status: string; triage_status: string; categories: { failure: number; refusal: number; chatter: number } }[]
    }
    assert.equal(runsCur.total, 4)
    assert.ok(runsCur.runs.every((r) => r.build_status !== "superseded"))
    assert.equal(runsCur.runs.find((r) => r.program === "beta")?.triage_status, "HEALTHY")

    // Pure library parity (including triage_status and run categories)
    const scan = scanArchives(archivesDir)
    assert.deepEqual(
      runsResult({ root: archivesDir, lines: scan.lines, since: null, program: null, limit: 50, hideOldBuilds: true, env: testEnv }).runs,
      runsCur.runs,
    )
    assert.deepEqual(
      summaryResult({ root: archivesDir, lines: scan.lines, since: null, program: null, limit: 50, hideOldBuilds: true, env: testEnv }).programs,
      sumCur.programs,
    )
  })

  it("assigns REFUSAL_ONLY and CHATTER_ONLY triage_status without mislabeling ERROR-level refusals as failures", async () => {
    assert.equal(classifyTriageStatus({ activeFailures: 0, activeRefusals: 2, activeChatter: 1 }), "REFUSAL_ONLY")
    assert.equal(classifyRunTriageStatus({ failure: 0, refusal: 3, chatter: 0 }, "current"), "REFUSAL_ONLY")
    assert.equal(classifyRunTriageStatus({ failure: 0, refusal: 0, chatter: 2 }, "unknown"), "CHATTER_ONLY")
    assert.equal(classifyRunTriageStatus({ failure: 1, refusal: 0, chatter: 0 }, "superseded"), "OLD_BUILD_ONLY")

    const isoDir = mkdtempSync(join(tmpdir(), "tracehound-triage-status-"))
    try {
      mkdirSync(join(isoDir, "guard"), { recursive: true })
      mkdirSync(join(isoDir, "noisy"), { recursive: true })
      writeFileSync(
        join(isoDir, "guard", "20261227_150000_000_guard_ERROR.log"),
        "2026-12-27 15:00:01.000+00:00 | ERROR    | guard.cli | operator | Input refused | event=guard.input.refused | cmon_trace=01TRG1\n",
      )
      writeFileSync(
        join(isoDir, "noisy", "20261227_150100_000_noisy_WARN.log"),
        "2026-12-27 15:01:01.000+00:00 | WARN     | noisy.lock | operator | lock held | event=noisy.update.locked | cmon_trace=01TRN1\n",
      )
      const [sumRes, runsRes, sumText] = await Promise.all([
        runCliProc(["summary", "--dir", isoDir, "--json"]),
        runCliProc(["runs", "--dir", isoDir, "--json"]),
        runCliProc(["summary", "--dir", isoDir]),
      ])
      assert.equal(sumRes.code, 0)
      assert.equal(runsRes.code, 0)
      assert.equal(sumText.code, 0)
      const sumJson = JSON.parse(sumRes.stdout) as { programs: { program: string; outcome: string; triage_status: string }[] }
      const runsJson = JSON.parse(runsRes.stdout) as { runs: { program: string; outcome: string; triage_status: string; categories: { failure: number; refusal: number; chatter: number } }[] }
      const guardSum = sumJson.programs.find((p) => p.program === "guard")
      const noisySum = sumJson.programs.find((p) => p.program === "noisy")
      assert.equal(guardSum?.outcome, "ERROR")
      assert.equal(guardSum?.triage_status, "REFUSAL_ONLY")
      assert.equal(noisySum?.triage_status, "CHATTER_ONLY")
      const guardRun = runsJson.runs.find((r) => r.program === "guard")
      assert.equal(guardRun?.triage_status, "REFUSAL_ONLY")
      assert.deepEqual(guardRun?.categories, { failure: 0, refusal: 1, chatter: 0 })
      assert.match(sumText.stdout, /guard\s+REFUSAL_ONLY/)
      assert.match(sumText.stdout, /noisy\s+CHATTER_ONLY/)
    } finally {
      rmSync(isoDir, { recursive: true, force: true })
    }
  })

  it("refuses invalid --category values and disallowed flag placements with exit code 2", async () => {
    const [badCat, catOnRuns, catOnSummary, hideOnTrace] = await Promise.all([
      runCliProc(["problems", "--category", "bogus", "--dir", archivesDir]),
      runCliProc(["runs", "--category", "failure", "--dir", archivesDir]),
      runCliProc(["summary", "--category", "failure", "--dir", archivesDir]),
      runCliProc(["trace", "01TR000001", "--hide-old-builds", "--dir", archivesDir]),
    ])
    for (const res of [badCat, catOnRuns, catOnSummary, hideOnTrace]) {
      assert.equal(res.code, 2)
      assert.match(res.stderr, /^REFUSED:/m)
    }
    assert.match(badCat.stderr, /failure, refusal, chatter/)
  })
})
