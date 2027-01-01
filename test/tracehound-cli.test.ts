/**
 * The levels of the command line of tracehound - the rows SRQ-HRN-093 (the usage and the refusal
 * of an unknown word) and SRQ-HRN-104 (the machine-readable result on stdout).
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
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

function run(args: readonly string[], extraEnv: Record<string, string | undefined> = {}): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, CMON_LOG_DIR: logDir }
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete env[k]
    else env[k] = v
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

describe("the usage of the command line", { concurrency: 4 }, () => {
  it("prints the package version on --version and -V and leaves with 0", async () => {
    const flags = ["--version", "-V"] as const
    const results = await Promise.all(flags.map((flag) => run([flag])))
    for (let i = 0; i < flags.length; i += 1) {
      const result = results[i]!
      assert.equal(result.code, 0, `${flags[i]} failed: ${result.stderr}`)
      assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+/)
      assert.equal(result.stderr, "")
    }
  })

  it("prints the usage on --help and leaves with 0", async () => {
    const result = await run(["--help"])
    assert.equal(result.code, 0)
    assert.match(result.stdout, /Usage: tracehound <command> \[options\]/)
    for (const command of ["runs", "session", "trace", "problems", "summary", "uninstall"]) {
      assert.match(result.stdout, new RegExp(command))
    }
  })

  it("prints the usage on -h and leaves with 0", async () => {
    const result = await run(["-h"])
    assert.equal(result.code, 0)
    assert.match(result.stdout, /Usage: tracehound <command> \[options\]/)
  })

  it("prints the usage of the command on --help and leaves with 0", async () => {
    const commands = ["runs", "session", "trace", "problems", "summary", "uninstall"] as const
    const results = await Promise.all(commands.map((command) => run([command, "--help"])))
    for (let i = 0; i < commands.length; i += 1) {
      const result = results[i]!
      assert.equal(result.code, 0)
      assert.match(result.stdout, new RegExp(`Usage: tracehound ${commands[i]}`))
    }
  })
})

describe("the refusal of an unknown word", { concurrency: 6 }, () => {
  it("names the unknown command and lists the commands, and leaves with 2", async () => {
    const result = await run(["nope"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"nope"/)
    assert.match(result.stderr, /runs, session, trace, problems, summary/)
  })

  it("refuses a flag that stands before the command, and does not offer it as a valid flag", async () => {
    const result = await run(["--json"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"--json"/)
    assert.match(result.stderr, /starts with a command/)
    // The refusal must not offer the flag as one of the valid flags of the tool.
    assert.doesNotMatch(result.stderr, /Valid flags:/)
    assert.match(result.stderr, /Run: tracehound runs --json/)
  })

  it("names the unknown flag and lists the flags, and leaves with 2", async () => {
    const result = await run(["runs", "--nope"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"--nope"/)
    assert.match(result.stderr, /--dir, --since, --program, --limit, --json/)
  })

  it("names an unknown flag of one dash and does not take it for the id", async () => {
    const result = await run(["session", "-x"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /"-x"/)
    assert.match(result.stderr, /--dir, --since, --program, --limit, --json/)
  })

  it("names the flag that got no value, the form its value takes, and leaves with 2", async () => {
    const result = await run(["runs", "--dir"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /--dir/)
    assert.match(result.stderr, /Accepted: a path to the folder with the archives/)
    assert.match(result.stderr, /Run: tracehound runs --dir <path>/)
  })

  it("names the value that a flag that takes none got, and leaves with 2", async () => {
    const result = await run(["runs", "--json=yes"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED:/m)
    assert.match(result.stderr, /takes no value/)
    assert.match(result.stderr, /"yes"/)
  })

  it("names the command that got no id, and leaves with 2", async () => {
    const result = await run(["session"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /session/)
  })

  it("names the limit that is not a number, and leaves with 2", async () => {
    const result = await run(["runs", "--limit", "abc"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /"abc"/)
  })

  it("names the window that is neither a timestamp nor a window, and leaves with 2", async () => {
    const result = await run(["runs", "--since", "nonsense"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /"nonsense"/)
  })
})

describe("the result of a command", { concurrency: 6 }, () => {
  it("is JSON on stdout with --json, and the diagnostics stay on stderr", async () => {
    const result = await run(["runs", "--dir", archives, "--json"])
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

  it("answers with the summary of the archives", async () => {
    const result = await run(["summary", "--dir", archives, "--json"])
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

  it("answers with the lines of a trace and with the problems (WF-TRH-01)", async () => {
    const [trace, problems] = await Promise.all([
      run(["trace", "01JTRACE2", "--dir", archives, "--json"]),
      run(["problems", "--dir", archives, "--json"]),
    ])
    assert.equal(trace.code, 0)
    assert.equal((JSON.parse(trace.stdout) as { total: number }).total, 2)

    assert.equal(problems.code, 0)
    assert.equal((JSON.parse(problems.stdout) as { total: number }).total, 3)
  })

  it("answers with the lines of a session", async () => {
    const result = await run(["session", "ses_one", "--dir", archives, "--json"])
    assert.equal(result.code, 0)
    assert.equal((JSON.parse(result.stdout) as { total: number }).total, 5)
  })

  it("finds a session by its whole id only, with or without the host, and reads its whole archive (SRQ-TRH-003, WF-TRH-01)", async () => {
    const dir = join(workDir, "session-ids")
    mkdirSync(join(dir, "hooks"), { recursive: true })
    const line = (session: string, second: string, key: string): void =>
      writeFileSync(
        join(dir, "hooks", `session_${session}.log`),
        [
          `2026-01-01 12:00:${second}.000+00:00 | INFO     | hooks:run:1 | tester | keyless | event=hooks.keyless`,
          `2026-01-01 12:01:${second}.000+00:00 | INFO     | hooks:run:1 | tester | keyed | event=hooks.keyed | cmon_session=${key}`,
          "",
        ].join("\n"),
        "utf8",
      )
    line("host__ab12-one", "01", "host:ab12-one")
    line("host__ab12-two", "02", "host:ab12-two")

    const total = async (id: string): Promise<number> => {
      const result = await run(["session", id, "--dir", dir, "--json"])
      assert.equal(result.code, 0, `${id}: ${result.stderr}`)
      return (JSON.parse(result.stdout) as { total: number }).total
    }
    assert.deepEqual(await Promise.all([total("ab12-one"), total("host:ab12-one")]), [2, 2])

    for (const partial of ["ab12", "b12-one", "one", "host"]) {
      const result = await run(["session", partial, "--dir", dir, "--json"])
      assert.equal(result.code, 1, `the partial id ${partial} matched: ${result.stdout}`)
    }
  })

  it("fails for an id without a line and names the id and the filters, but keeps the sibling lanes (SRQ-TRH-003, WF-TRH-01)", async () => {
    const [session, trace, filtered, lanes, emptyMachine] = await Promise.all([
      run(["session", "ses_none", "--dir", archives, "--json"]),
      run(["trace", "01JNONE", "--dir", archives]),
      run(["trace", "01JTRACE2", "--dir", archives, "--since", "2026-06-01T00:00:00Z", "--program", "other", "--json"]),
      run(["session", "ses_none", "--dir", archives, "--siblings", "--json"], {
        CMONIQ_TOOLS_FILE: join(workDir, "no-tools.json"),
      }),
      run(["session", "ses_none", "--json"], { CMON_LOG_DIR: join(workDir, "never-written") }),
    ])
    for (const result of [session, trace, filtered]) {
      assert.equal(result.code, 1)
      assert.equal(result.stdout, "")
    }
    assert.match(session.stderr, /session "ses_none"/)
    assert.match(trace.stderr, /trace "01JNONE"/)
    assert.match(filtered.stderr, /trace "01JTRACE2"/)
    assert.match(filtered.stderr, /--since 2026-06-01T00:00:00Z/)
    assert.match(filtered.stderr, /--program other/)

    assert.equal(lanes.code, 0, lanes.stderr)
    const withLanes = JSON.parse(lanes.stdout) as { total: number; lanes: unknown[] }
    assert.equal(withLanes.total, 0)
    assert.ok(withLanes.lanes.length > 0)

    assert.equal(emptyMachine.code, 0, emptyMachine.stderr)
    assert.equal((JSON.parse(emptyMachine.stdout) as { total: number }).total, 0)
  })

  it("names the identity of the build that the archives recorded", async () => {
    const [runs, session] = await Promise.all([
      run(["runs", "--dir", buildArchives, "--json"]),
      run(["session", "ses_build", "--dir", buildArchives, "--json"]),
    ])
    assert.equal(runs.code, 0)
    const parsed = JSON.parse(runs.stdout) as { runs: { program: string; build_id: string }[] }
    assert.deepEqual(
      parsed.runs.map((run) => `${run.program}:${run.build_id}`).sort(),
      ["legacy:unknown", "mytool:1111111111111111", "mytool:2222222222222222", "other:3333333333333333"],
    )

    assert.equal(session.code, 0)
    const lines = JSON.parse(session.stdout) as { build_ids: string[] }
    assert.deepEqual(lines.build_ids, ["1111111111111111", "2222222222222222", "unknown"])
  })

  it("keeps the result of a command on stdout and the diagnostics on stderr", async () => {
    const result = await run(["runs", "--dir", archives])
    assert.equal(result.code, 0)
    assert.match(result.stdout, /^runs: 3 of 3/)
    assert.equal(result.stderr.includes("Usage:"), false)
  })
})

describe("a folder that cannot be read", () => {
  it("fails with 1 instead of answering with fewer archives than there are (WF-TRH-01)", async () => {
    // A folder the process may not read is not an empty folder: the answer would be a lie.
    const locked = mkdtempSync(join(tmpdir(), "tracehound-locked-"))
    const programDir = join(locked, "locked")
    mkdirSync(programDir, { recursive: true })
    writeFileSync(join(programDir, "20260101_120000_000_locked.log"), "")
    chmodSync(programDir, 0o000)
    try {
      const result = await run(["runs", "--dir", locked, "--json"])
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
  it("creates, modifies, and deletes no files in the scanned archive folder during query commands", async () => {
    const isolatedRoot = writeFixtureArchives(join(workDir, "readonly-archives"))
    const before = readdirSync(isolatedRoot, { recursive: true }).sort()
    const emptyXdg = join(workDir, "empty-xdg-state")

    const argSets = [
      ["runs", "--json"],
      ["summary", "--json"],
      ["problems", "--json"],
      ["session", "ses_one", "--json"],
      ["trace", "01JTRACE2", "--json"],
    ]
    const [emptyRes, ...queryRuns] = await Promise.all([
      run(["runs", "--json"], { XDG_STATE_HOME: emptyXdg, CMON_LOG_DIR: undefined }),
      ...argSets.map((args) => run(args, { CMON_LOG_DIR: isolatedRoot })),
    ])
    for (let i = 0; i < argSets.length; i += 1) {
      assert.equal(queryRuns[i]!.code, 0, `${argSets[i]!.join(" ")} failed: ${queryRuns[i]!.stderr}`)
    }
    const after = readdirSync(isolatedRoot, { recursive: true }).sort()
    assert.deepEqual(after, before, "query commands must not create tracehound/ logs inside the archive folder")

    assert.equal(emptyRes.code, 0, emptyRes.stderr)
    assert.equal(existsSync(join(emptyXdg, "cmon-logging")), false, "querying an absent default archive folder must not create it")
  })
})
