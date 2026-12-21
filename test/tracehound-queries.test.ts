/**
 * The queries of tracehound over the archives of cmon-logging - the text archives and the JSONL
 * archives of the family.
 */
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after, describe, it } from "node:test"
import {
  buildIdentitiesByArchive,
  isRunEndLine,
  scanArchives,
  unreadableFolders,
} from "../src/archives.js"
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
} from "./fixture/archives.js"

const root = mkdtempSync(join(tmpdir(), "tracehound-queries-"))
const archives = writeFixtureArchives(root)
const scan = scanArchives(archives)

const buildRoot = mkdtempSync(join(tmpdir(), "tracehound-build-"))
const buildArchives = writeBuildIdentityArchives(buildRoot)
const buildScan = scanArchives(buildArchives)

after(() => {
  rmSync(root, { recursive: true, force: true })
  rmSync(buildRoot, { recursive: true, force: true })
})

function context(overrides: Partial<QueryContext> = {}): QueryContext {
  return { root: archives, lines: scan.lines, since: null, program: null, limit: 50, ...overrides }
}

/** The context of the archives whose runs recorded the identity of their build. */
function buildContext(overrides: Partial<QueryContext> = {}): QueryContext {
  return {
    root: buildArchives,
    lines: buildScan.lines,
    since: null,
    program: null,
    limit: 50,
    ...overrides,
  }
}

describe("the archives", () => {
  it("reads the archives of the programs and leaves the summary of a program alone", () => {
    assert.equal(scan.files, 3)
    assert.equal(scan.lines.length, 7)
    assert.equal(scan.skipped, 0)
  })

  it("names the program of every line, in a text archive and in a JSONL archive", () => {
    const programs = new Set(scan.lines.map((line) => line.program))
    assert.deepEqual([...programs].sort(), ["mytool", "other"])
  })

  it("reads the trace, the session and the event of a line", () => {
    const line = scan.lines[0]
    assert.equal(line.trace, TEXT_TRACE)
    assert.equal(line.event, "mytool.run.started")
    assert.equal(line.sessionKey, "host:ses_one")
  })

  it("names the moment of a line, in both archive formats", () => {
    const text = scan.lines.find((line) => line.archive.endsWith(".log"))
    const jsonl = scan.lines.find((line) => line.archive.endsWith(".jsonl"))
    assert.equal(text?.time, Date.parse("2026-01-01T12:00:00.000Z"))
    assert.equal(jsonl?.time, Date.parse("2026-01-01T13:00:00.000Z"))
  })

  it("says that a folder could not be read, and that a missing folder is no folder", () => {
    const missing = join(root, "does-not-exist")
    assert.deepEqual(unreadableFolders(missing), [])
    assert.deepEqual(unreadableFolders(root), [])
  })
})

describe("the runs", () => {
  it("are the archives of the folder, the newest first", () => {
    const result = runsResult(context())
    assert.equal(result.total, 3)
    assert.equal(result.runs[0].archive, "other/20260101_130000_000_other.jsonl")
    assert.equal(result.runs[0].program, "other")
  })

  it("are ordered by the moment, not by the text of the timestamp", () => {
    // The text archive is the newer one, but its text sorts before the text of the JSONL
    // archive: the order of the runs must follow the moment and not the text.
    const mixed = writeMixedFormatArchives(mkdtempSync(join(tmpdir(), "tracehound-mixed-")))
    const mixedContext: QueryContext = {
      root: mixed,
      lines: scanArchives(mixed).lines,
      since: null,
      program: null,
      limit: 50,
    }
    const result = runsResult(mixedContext)
    assert.equal(result.runs[0].archive, "mixed/20260101_150000_000_mixed.log")
    assert.equal(result.runs[1].archive, "mixed/20260101_090000_000_mixed.jsonl")
    rmSync(mixed, { recursive: true, force: true })
  })

  it("carry the outcome of the worst line of the archive", () => {
    const result = runsResult(context())
    const run = result.runs.find((entry) => entry.program === "mytool" && entry.kind === "run")
    assert.ok(run)
    assert.equal(run.outcome, "ERROR")
    assert.equal(run.errors, 1)
    assert.equal(run.warnings, 1)
    assert.equal(run.lines, 4)
  })

  it("know the session archive apart from the archive of a run", () => {
    const result = runsResult(context())
    const session = result.runs.find((entry) => entry.kind === "session")
    assert.ok(session)
    assert.equal(session.session, "host__ses_one")
  })
})

describe("the lines of a session", () => {
  it("are the lines of the correlation and the lines of the session archive", () => {
    const result = sessionResult(context(), "ses_one")
    assert.equal(result.total, 5)
    assert.equal(result.lines[0].event, "mytool.run.started")
    assert.equal(result.lines[4].event, "mytool.session.line")
  })

  it("are the lines of the trace", () => {
    assert.equal(traceResult(context(), TEXT_TRACE).total, 5)
    assert.equal(traceResult(context(), JSONL_TRACE).total, 2)
  })

  it("are the oldest lines first", () => {
    assert.equal(traceResult(context(), TEXT_TRACE).lines[0].event, "mytool.run.started")
    assert.equal(traceResult(context(), JSONL_TRACE).lines[0].event, "other.run.started")
  })
})

describe("the problems", () => {
  it("are the lines that warned or failed, the newest first", () => {
    const result = problemsResult(context())
    assert.equal(result.total, 3)
    assert.equal(result.lines[0].level, "WARN")
    assert.equal(result.lines[0].program, "other")
  })
})

describe("the summary", () => {
  it("counts the lines, the runs and the levels of every program", () => {
    const result = summaryResult(context())
    assert.equal(result.total, 2)
    assert.equal(result.totals.lines, 7)
    assert.equal(result.totals.runs, 3)
    assert.equal(result.totals.errors, 1)
    assert.equal(result.totals.warnings, 2)
    const mytool = result.programs.find((entry) => entry.program === "mytool")
    assert.ok(mytool)
    assert.equal(mytool.lines, 5)
    assert.equal(mytool.runs, 2)
  })
})

describe("the filters of the command line", () => {
  it("keep only the lines of the program that was named", () => {
    const result = summaryResult(context({ program: "other" }))
    assert.equal(result.total, 1)
    assert.equal(result.totals.lines, 2)
  })

  it("keep only the lines that happened since the window", () => {
    const since = new Date("2026-01-01T12:00:02Z")
    const result = problemsResult(context({ since }))
    assert.equal(result.total, 3)
    const older = problemsResult(context({ since: new Date("2026-01-01T13:00:01Z") }))
    assert.equal(older.total, 1)
  })

  it("keep at most the number of entries that was asked for", () => {
    const result = runsResult(context({ limit: 2 }))
    assert.equal(result.count, 2)
    assert.equal(result.total, 3)
  })

  it("keep only the runs of the program that was named", () => {
    const result = runsResult(context({ program: "other" }))
    assert.equal(result.total, 1)
    assert.equal(result.count, 1)
    assert.equal(result.runs[0].archive, "other/20260101_130000_000_other.jsonl")
  })

  it("keep only the runs that hold a line that happened since the window", () => {
    const result = runsResult(context({ since: new Date("2026-01-01T12:00:04Z") }))
    assert.equal(result.total, 2)
    assert.equal(result.runs[0].archive, "other/20260101_130000_000_other.jsonl")
  })

  it("keep the first entries of the ordered result of the command", () => {
    const result = problemsResult(context({ limit: 1 }))
    assert.equal(result.total, 3)
    assert.equal(result.count, 1)
    assert.equal(result.lines[0].program, "other")
  })
})

describe("the identity of the build", () => {
  it("is the one that the end line of the archive recorded", () => {
    const result = runsResult(buildContext())
    const run = result.runs.find((entry) => entry.archive.endsWith("20260103_120000_000_mytool.log"))
    assert.ok(run)
    assert.equal(run.build_id, "1111111111111111")
  })

  it("keeps two runs of two builds apart", () => {
    const result = runsResult(buildContext())
    assert.deepEqual(
      result.runs.map((run) => run.build_id).sort(),
      ["1111111111111111", "2222222222222222", "3333333333333333", "unknown"],
    )
  })

  it("is read from the fields of a JSONL archive as well", () => {
    const result = runsResult(buildContext())
    const run = result.runs.find((entry) => entry.program === "other")
    assert.ok(run)
    assert.equal(run.build_id, "3333333333333333")
  })

  it("is unknown for an archive whose run recorded none", () => {
    // The archive of a build that is older than the identity has no end line: the identity is
    // not guessed from the checkout of the machine that reads the archive.
    const result = runsResult(buildContext())
    const run = result.runs.find((entry) => entry.program === "legacy")
    assert.ok(run)
    assert.equal(run.build_id, "unknown")
  })

  it("names every build that wrote the lines of a session", () => {
    const result = sessionResult(buildContext(), "ses_build")
    assert.deepEqual(result.build_ids, ["1111111111111111", "2222222222222222", "unknown"])
  })

  it("names the one build that wrote the lines of a session", () => {
    const result = sessionResult(buildContext(), "ses_other")
    assert.deepEqual(result.build_ids, ["3333333333333333"])
  })

  it("is unknown for a session whose archives recorded none", () => {
    const result = sessionResult(context(), "ses_one")
    assert.deepEqual(result.build_ids, ["unknown"])
  })

  it("is unknown for a session without a line", () => {
    const result = sessionResult(context(), "ses_none")
    assert.deepEqual(result.build_ids, ["unknown"])
  })

  it("is read from the end line of the archive", () => {
    const end = buildScan.lines.find((line) => line.event === "mytool.run.finished")
    assert.ok(end)
    assert.equal(isRunEndLine(end), true)
    assert.equal(isRunEndLine(buildScan.lines[0]), false)
    const identities = buildIdentitiesByArchive(buildScan.lines)
    assert.equal(identities.get(end.archive), "1111111111111111")
    // The archive of the run that recorded no identity is not in the map: the caller names it
    // unknown.
    assert.equal(identities.has("legacy/20260103_150000_000_legacy.log"), false)
  })
})

describe("large archives", () => {
  it("scanArchives handles an archive with >150,000 lines without overflowing the call stack", () => {
    const bigRoot = mkdtempSync(join(tmpdir(), "tracehound-big-"))
    try {
      const dir = join(bigRoot, "bigtool")
      mkdirSync(dir, { recursive: true })
      const line = JSON.stringify({
        timestamp: "2026-01-01T12:00:00Z",
        level: "INFO",
        logger: "bigtool",
        message: "ok",
      })
      const count = 150_000
      writeFileSync(join(dir, "20260101_120000_000_bigtool.jsonl"), `${Array(count).fill(line).join("\n")}\n`)
      const scanned = scanArchives(bigRoot)
      assert.equal(scanned.lines.length, count)
    } finally {
      rmSync(bigRoot, { recursive: true, force: true })
    }
  })
})
