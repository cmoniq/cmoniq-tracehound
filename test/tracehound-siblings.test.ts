/**
 * The lanes of the sibling tools: the tools of the registry of the machine are asked with their
 * own `--json` command, the absent ones are skipped, and the store of another tool is never
 * opened.
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { composeSiblingLanes, LANE_TIMEOUT_MS } from "../src/siblings.js"
import { writeFixtureArchives } from "./fixture/archives.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-siblings-"))
const archives = writeFixtureArchives(join(workDir, "archives"))
// The log of the tool goes into the work folder of the test: the state folder of the machine
// is never written to, whatever the machine the test runs on.
const logDir = join(workDir, "logs")

after(() => {
  rmSync(workDir, { recursive: true, force: true })
})

interface CliRun {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

interface Lane {
  readonly tool: string
  readonly status: string
  readonly reason: string | null
  readonly duration_ms: number
  readonly data: unknown
}

let caseCounter = 0

/** Isolated bin + registry fixture so sibling tests can execute concurrently without races. */
function makeCaseFixture() {
  const dir = join(workDir, `case-${++caseCounter}`)
  const binDir = join(dir, "bin")
  const registry = join(dir, "cmoniq-tools.json")
  mkdirSync(binDir, { recursive: true })
  const writeExecutable = (tool: string, body: string): void => {
    const path = join(binDir, tool)
    writeFileSync(path, body, "utf8")
    chmodSync(path, 0o755)
  }
  return {
    dir,
    binDir,
    registry,
    writeStub: (tool: string) => writeExecutable(tool, `#!/bin/sh\nprintf '{"tool":"${tool}","args":"%s"}\\n' "$*"\n`),
    writeFailingStub: (tool: string) => writeExecutable(tool, "#!/bin/sh\necho 'the tool failed' >&2\nexit 3\n"),
    writeTextStub: (tool: string) => writeExecutable(tool, "#!/bin/sh\necho 'the tool answered with words'\n"),
    writeHangingStub: (tool: string) => writeExecutable(tool, "#!/bin/sh\nexec /bin/sleep 30\n"),
    writeMarkingStub: (tool: string, mark: string) =>
      writeExecutable(tool, `#!/bin/sh\nprintf 'asked' > "${mark}"\nprintf '{"tool":"${tool}"}\\n'\n`),
    writeRegistry: (tools: readonly string[]) => {
      const entries: Record<string, unknown> = {}
      for (const tool of tools) entries[tool] = { package: `@cmoniq/cmoniq-${tool}` }
      writeFileSync(registry, JSON.stringify({ version: 1, tools: entries }, null, 2), "utf8")
    },
    env: (): NodeJS.ProcessEnv => ({
      ...process.env,
      PATH: binDir,
      CMONIQ_TOOLS_FILE: registry,
      CMON_LOG_DIR: logDir,
    }),
    run: (args: readonly string[]): Promise<CliRun> =>
      new Promise((resolveRun) => {
        execFile(
          process.execPath,
          [CLI, ...args],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              PATH: binDir,
              CMONIQ_TOOLS_FILE: registry,
              CMON_LOG_DIR: logDir,
            },
          },
          (err, stdout, stderr) => {
            const code = err && typeof (err as NodeJS.ErrnoException & { code?: number | string }).code === "number"
              ? ((err as unknown as { code: number }).code)
              : err
                ? 1
                : 0
            resolveRun({ code, stdout: stdout ?? "", stderr: stderr ?? "" })
          },
        )
      }),
  }
}

function lanesOf(result: CliRun): Lane[] {
  return (JSON.parse(result.stdout) as { lanes?: Lane[] }).lanes ?? []
}

describe("the lanes of the sibling tools", { concurrency: 4 }, () => {
  it("asks the tools of the registry and skips the tools the registry does not name", async () => {
    const fx = makeCaseFixture()
    fx.writeStub("rattorney")
    fx.writeStub("reqcoon")
    fx.writeStub("quotapus")
    fx.writeRegistry(["rattorney", "reqcoon"])

    const result = await fx.run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const lanes = lanesOf(result)
    assert.equal(lanes.length, 4)

    const rattorney = lanes.find((lane) => lane.tool === "rattorney")
    assert.equal(rattorney?.status, "ok")
    assert.deepEqual(rattorney?.data, {
      tool: "rattorney",
      args: "request status --session ses_one",
    })

    const reqcoon = lanes.find((lane) => lane.tool === "reqcoon")
    assert.equal(reqcoon?.status, "ok")
    assert.deepEqual(reqcoon?.data, { tool: "reqcoon", args: "report --json" })

    const squirrelevant = lanes.find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "skipped")
    assert.match(squirrelevant?.reason ?? "", /the registry of the machine does not name the tool/)

    // The tool is on the PATH, but the registry does not name it: the registry decides.
    const quotapus = lanes.find((lane) => lane.tool === "quotapus")
    assert.equal(quotapus?.status, "skipped")
  })

  it("skips the tool of the registry that is not installed on the machine", async () => {
    const fx = makeCaseFixture()
    fx.writeStub("rattorney")
    // The registry names a tool that no stub stands for: the tool is not installed.
    fx.writeRegistry(["rattorney", "squirrelevant"])

    const result = await fx.run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "skipped")
    assert.match(squirrelevant?.reason ?? "", /the tool is not installed on this machine/)
  })

  it("reports the tool that gives no answer instead of hiding it (WF-TRH-01)", async () => {
    const fx = makeCaseFixture()
    fx.writeStub("rattorney")
    fx.writeFailingStub("squirrelevant")
    fx.writeRegistry(["rattorney", "squirrelevant"])

    const result = await fx.run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "failed")
    assert.match(squirrelevant?.reason ?? "", /exited with 3/)
    assert.equal(squirrelevant?.data, null)
  })

  it("reports the tool that answers with something else than JSON as failed", async () => {
    const fx = makeCaseFixture()
    fx.writeStub("rattorney")
    fx.writeTextStub("squirrelevant")
    fx.writeRegistry(["rattorney", "squirrelevant"])

    const result = await fx.run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "failed")
    assert.match(squirrelevant?.reason ?? "", /not JSON/)
    assert.equal(squirrelevant?.data, null)
  })

  it("gives up on the tool that does not answer within the timeout", () => {
    const fx = makeCaseFixture()
    fx.writeStub("rattorney")
    fx.writeHangingStub("squirrelevant")
    fx.writeRegistry(["rattorney", "squirrelevant"])

    assert.equal(LANE_TIMEOUT_MS, 5000)
    const lanes = composeSiblingLanes({
      command: "session",
      id: "ses_one",
      env: fx.env(),
      timeoutMs: 150,
    })

    const squirrelevant = lanes.find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "failed")
    assert.match(squirrelevant?.reason ?? "", /ETIMEDOUT/)
    assert.equal(squirrelevant?.data, null)
  })

  it("asks the tool of the session for a session and never for a trace", async () => {
    const fx = makeCaseFixture()
    // The stub leaves a mark when it is asked, so the test sees a tool that was never called.
    const mark = join(fx.dir, "attorney-was-asked")
    fx.writeMarkingStub("rattorney", mark)
    fx.writeRegistry(["rattorney"])

    const session = await fx.run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(session.code, 0)
    assert.equal(existsSync(mark), true, "the tool answered the lane of the session")

    rmSync(mark, { force: true })
    const trace = await fx.run(["trace", "01JTRACE1", "--dir", archives, "--siblings", "--json"])
    assert.equal(trace.code, 0)

    const rattorney = lanesOf(trace).find((lane) => lane.tool === "rattorney")
    assert.equal(rattorney?.status, "skipped")
    assert.match(rattorney?.reason ?? "", /the lane answers for a session/)
    assert.equal(existsSync(mark), false, "the tool of the session was not asked for a trace")
  })

  it("asks no lane at all when the command line did not ask for them", async () => {
    const fx = makeCaseFixture()
    fx.writeStub("rattorney")
    fx.writeRegistry(["rattorney"])

    const result = await fx.run(["session", "ses_one", "--dir", archives, "--json"])
    assert.equal(result.code, 0)
    assert.equal(lanesOf(result).length, 0)
  })

  it("refuses the flag of the lanes on a command that has no lanes", async () => {
    const fx = makeCaseFixture()
    const result = await fx.run(["runs", "--dir", archives, "--siblings"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED: tracehound runs does not know the flag "--siblings"\.$/m)
  })
})
