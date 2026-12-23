/**
 * The levels of the command line of tracehound - the rows SRQ-HRN-093 (the usage and the refusal
 * of an unknown word) and SRQ-HRN-104 (the machine-readable result on stdout).
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { defaultArchiveRoot } from "../src/cli.js"
import { writeBuildIdentityArchives, writeFixtureArchives } from "./fixture/archives.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-cli-"))
const logDir = join(workDir, "logs")
const archives = writeFixtureArchives(join(workDir, "archives"))
const buildArchives = writeBuildIdentityArchives(join(workDir, "build-archives"))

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

describe("the folder with the archives", () => {
  it("is the folder of the environment, or the state folder of the user", () => {
    assert.equal(defaultArchiveRoot({ CMON_LOG_DIR: "/tmp/logs" }), "/tmp/logs")
    assert.equal(defaultArchiveRoot({ HOME: "/home/user" }), "/home/user/.local/state/cmon-logging")
    assert.equal(
      defaultArchiveRoot({ HOME: "/home/user", XDG_STATE_HOME: "/state" }),
      "/state/cmon-logging",
    )
  })
})

describe("the usage of the command line", () => {
  it("prints the package version on --version and -V and leaves with 0", () => {
    for (const flag of ["--version", "-V"]) {
      const result = run([flag])
      assert.equal(result.code, 0, `${flag} failed: ${result.stderr}`)
      assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+/)
      assert.equal(result.stderr, "")
    }
  })

  it("prints the usage on --help and leaves with 0", () => {
    const result = run(["--help"])
    assert.equal(result.code, 0)
    assert.match(result.stdout, /Usage: tracehound <command> \[options\]/)
    for (const command of ["runs", "session", "trace", "problems", "summary", "uninstall"]) {
      assert.match(result.stdout, new RegExp(command))
    }
  })

  it("prints the usage on -h and leaves with 0", () => {
    const result = run(["-h"])
    assert.equal(result.code, 0)
    assert.match(result.stdout, /Usage: tracehound <command> \[options\]/)
  })

  it("prints the usage of the command on --help and leaves with 0", () => {
    for (const command of ["runs", "session", "trace", "problems", "summary", "uninstall"]) {
      const result = run([command, "--help"])
      assert.equal(result.code, 0)
      assert.match(result.stdout, new RegExp(`Usage: tracehound ${command}`))
    }
  })
})

describe("the refusal of an unknown word", () => {
  it("names the unknown command and lists the commands, and leaves with 2", () => {
    const result = run(["nope"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"nope"/)
    assert.match(result.stderr, /runs, session, trace, problems, summary/)
  })

  it("refuses a flag that stands before the command, and does not offer it as a valid flag", () => {
    const result = run(["--json"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"--json"/)
    assert.match(result.stderr, /starts with a command/)
    // The refusal must not offer the flag as one of the valid flags of the tool.
    assert.doesNotMatch(result.stderr, /Valid flags:/)
    assert.match(result.stderr, /Run: tracehound runs --json/)
  })

  it("names the unknown flag and lists the flags, and leaves with 2", () => {
    const result = run(["runs", "--nope"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"--nope"/)
    assert.match(result.stderr, /--dir, --since, --program, --limit, --json/)
  })

  it("names an unknown flag of one dash and does not take it for the id", () => {
    const result = run(["session", "-x"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"-x"/)
    assert.match(result.stderr, /--dir, --since, --program, --limit, --json/)
  })

  it("names the flag that got no value, the form its value takes, and leaves with 2", () => {
    const result = run(["runs", "--dir"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /--dir/)
    assert.match(result.stderr, /Accepted: a path to the folder with the archives/)
    assert.match(result.stderr, /Run: tracehound runs --dir <path>/)
  })

  it("names the value that a flag that takes none got, and leaves with 2", () => {
    const result = run(["runs", "--json=yes"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /takes no value/)
    assert.match(result.stderr, /"yes"/)
  })

  it("names the command that got no id, and leaves with 2", () => {
    const result = run(["session"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /session/)
  })

  it("names the limit that is not a number, and leaves with 2", () => {
    const result = run(["runs", "--limit", "abc"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /"abc"/)
  })

  it("names the window that is neither a timestamp nor a window, and leaves with 2", () => {
    const result = run(["runs", "--since", "nonsense"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /"nonsense"/)
  })
})

describe("the result of a command", () => {
  it("is JSON on stdout with --json, and the diagnostics stay on stderr", () => {
    const result = run(["runs", "--dir", archives, "--json"])
    assert.equal(result.code, 0)
    const parsed = JSON.parse(result.stdout) as {
      command: string
      count: number
      runs: { program: string; outcome: string }[]
    }
    assert.equal(parsed.command, "runs")
    assert.equal(parsed.count, 3)
    assert.deepEqual(
      parsed.runs.map((run) => run.program).sort(),
      ["mytool", "mytool", "other"],
    )
    assert.match(result.stderr, /the command line of tracehound was called/)
  })

  it("answers with the summary of the archives", () => {
    const result = run(["summary", "--dir", archives, "--json"])
    assert.equal(result.code, 0)
    const parsed = JSON.parse(result.stdout) as {
      command: string
      totals: { lines: number; runs: number; errors: number; warnings: number }
    }
    assert.equal(parsed.command, "summary")
    assert.equal(parsed.totals.lines, 7)
    assert.equal(parsed.totals.runs, 3)
    assert.equal(parsed.totals.errors, 1)
    assert.equal(parsed.totals.warnings, 2)
  })

  it("answers with the lines of a trace and with the problems", () => {
    const trace = run(["trace", "01JTRACE2", "--dir", archives, "--json"])
    assert.equal(trace.code, 0)
    assert.equal((JSON.parse(trace.stdout) as { total: number }).total, 2)

    const problems = run(["problems", "--dir", archives, "--json"])
    assert.equal(problems.code, 0)
    assert.equal((JSON.parse(problems.stdout) as { total: number }).total, 3)
  })

  it("answers with the lines of a session", () => {
    const result = run(["session", "ses_one", "--dir", archives, "--json"])
    assert.equal(result.code, 0)
    assert.equal((JSON.parse(result.stdout) as { total: number }).total, 5)
  })

  it("names the identity of the build that the archives recorded", () => {
    const runs = run(["runs", "--dir", buildArchives, "--json"])
    assert.equal(runs.code, 0)
    const parsed = JSON.parse(runs.stdout) as { runs: { program: string; build_id: string }[] }
    assert.deepEqual(
      parsed.runs.map((run) => `${run.program}:${run.build_id}`).sort(),
      ["legacy:unknown", "mytool:1111111111111111", "mytool:2222222222222222", "other:3333333333333333"],
    )

    const session = run(["session", "ses_build", "--dir", buildArchives, "--json"])
    assert.equal(session.code, 0)
    const lines = JSON.parse(session.stdout) as { build_ids: string[] }
    assert.deepEqual(lines.build_ids, ["1111111111111111", "2222222222222222", "unknown"])
  })

  it("keeps the result of a command on stdout and the diagnostics on stderr", () => {
    const result = run(["runs", "--dir", archives])
    assert.equal(result.code, 0)
    assert.match(result.stdout, /^runs: 3 of 3/)
    assert.equal(result.stderr.includes("Usage:"), false)
  })
})

describe("a folder that cannot be read", () => {
  it("fails with 1 instead of answering with fewer archives than there are", () => {
    // A folder the process may not read is not an empty folder: the answer would be a lie.
    const locked = mkdtempSync(join(tmpdir(), "tracehound-locked-"))
    const programDir = join(locked, "locked")
    mkdirSync(programDir, { recursive: true })
    writeFileSync(join(programDir, "20260101_120000_000_locked.log"), "")
    chmodSync(programDir, 0o000)
    try {
      const result = run(["runs", "--dir", locked, "--json"])
      assert.equal(result.code, 1)
      assert.match(result.stderr, /^ERROR:/m)
      // The refusal names the folder and the way out, so that the answer can be made whole.
      assert.match(result.stderr, new RegExp(programDir))
      assert.match(result.stderr, /chmod u\+r/)
      assert.match(result.stderr, /tracehound runs --dir/)
      assert.equal(result.stdout, "")
    } finally {
      chmodSync(programDir, 0o755)
      rmSync(locked, { recursive: true, force: true })
    }
  })
})

describe("read-only archive guarantee (SRQ-TRH-001)", () => {
  it("creates, modifies, and deletes no files in the scanned archive folder during query commands", () => {
    const isolatedRoot = writeFixtureArchives(join(workDir, "readonly-archives"))
    const before = readdirSync(isolatedRoot, { recursive: true }).sort()

    for (const args of [["runs", "--json"], ["summary", "--json"], ["problems", "--json"], ["session", "ses_one", "--json"], ["trace", "01JTRACE2", "--json"]]) {
      const result = spawnSync(process.execPath, [CLI, ...args], {
        encoding: "utf8",
        env: { ...process.env, CMON_LOG_DIR: isolatedRoot },
      })
      assert.equal(result.status, 0, `${args.join(" ")} failed: ${result.stderr}`)
    }

    const after = readdirSync(isolatedRoot, { recursive: true }).sort()
    assert.deepEqual(after, before, "query commands must not create tracehound/ logs inside the archive folder")

    const emptyXdg = join(workDir, "empty-xdg-state")
    const missingEnv: NodeJS.ProcessEnv = { ...process.env, XDG_STATE_HOME: emptyXdg }
    delete missingEnv.CMON_LOG_DIR
    const emptyRes = spawnSync(process.execPath, [CLI, "runs", "--json"], {
      encoding: "utf8",
      env: missingEnv,
    })
    assert.equal(emptyRes.status, 0, emptyRes.stderr)
    assert.equal(existsSync(join(emptyXdg, "cmon-logging")), false, "querying an absent default archive folder must not create it")
  })
})
