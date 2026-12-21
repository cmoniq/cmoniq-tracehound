/**
 * The lanes of the sibling tools: the tools of the registry of the machine are asked with their
 * own `--json` command, the absent ones are skipped, and the store of another tool is never
 * opened.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { writeFixtureArchives } from "./fixture/archives.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-siblings-"))
const archives = writeFixtureArchives(join(workDir, "archives"))
const binDir = join(workDir, "bin")
const registry = join(workDir, "cmoniq-tools.json")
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

/** Writes a tool that answers with JSON, the way the tools of the family answer. */
function writeStub(tool: string): void {
  mkdirSync(binDir, { recursive: true })
  const path = join(binDir, tool)
  writeFileSync(path, `#!/bin/sh\nprintf '{"tool":"${tool}","args":"%s"}\\n' "$*"\n`, "utf8")
  chmodSync(path, 0o755)
}

/** Writes a tool that gives no answer. */
function writeFailingStub(tool: string): void {
  mkdirSync(binDir, { recursive: true })
  const path = join(binDir, tool)
  writeFileSync(path, "#!/bin/sh\necho 'the tool failed' >&2\nexit 3\n", "utf8")
  chmodSync(path, 0o755)
}

/** Writes a tool that answers with text instead of with JSON. */
function writeTextStub(tool: string): void {
  mkdirSync(binDir, { recursive: true })
  const path = join(binDir, tool)
  writeFileSync(path, "#!/bin/sh\necho 'the tool answered with words'\n", "utf8")
  chmodSync(path, 0o755)
}

/** Writes a tool that never answers: the lane gives up on it after the timeout. */
function writeHangingStub(tool: string): void {
  mkdirSync(binDir, { recursive: true })
  const path = join(binDir, tool)
  // The PATH of the test holds the stubs alone, so the sleep is named with its own path.
  writeFileSync(path, "#!/bin/sh\nexec /bin/sleep 30\n", "utf8")
  chmodSync(path, 0o755)
}

/** Writes a tool that leaves a mark when it is asked, so a test can see that it was not. */
function writeMarkingStub(tool: string, mark: string): void {
  mkdirSync(binDir, { recursive: true })
  const path = join(binDir, tool)
  writeFileSync(path, `#!/bin/sh\nprintf 'asked' > "${mark}"\nprintf '{"tool":"${tool}"}\\n'\n`, "utf8")
  chmodSync(path, 0o755)
}

/** Takes a tool off the machine. */
function removeStub(tool: string): void {
  rmSync(join(binDir, tool), { force: true })
}

/** Writes the registry of the machine, with the tools it names. */
function writeRegistry(tools: readonly string[]): void {
  const entries: Record<string, unknown> = {}
  for (const tool of tools) entries[tool] = { package: `@cmoniq/cmoniq-${tool}` }
  writeFileSync(registry, JSON.stringify({ version: 1, tools: entries }, null, 2), "utf8")
}

/**
 * Runs the command line with the stub tools as the only tools of the machine.
 *
 * The PATH holds the folder of the stubs and nothing else, so a tool of the real machine is
 * never asked and the test never touches the store of another tool.
 */
function run(args: readonly string[]): CliRun {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: binDir,
      CMONIQ_TOOLS_FILE: registry,
      CMON_LOG_DIR: logDir,
    },
  })
  return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr }
}

function lanesOf(result: CliRun): Lane[] {
  return (JSON.parse(result.stdout) as { lanes?: Lane[] }).lanes ?? []
}

describe("the lanes of the sibling tools", () => {
  it("asks the tools of the registry and skips the tools the registry does not name", () => {
    writeStub("rattorney")
    writeStub("reqcoon")
    writeStub("quotapus")
    writeRegistry(["rattorney", "reqcoon"])

    const result = run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const lanes = lanesOf(result)
    assert.equal(lanes.length, 4)

    const rattorney = lanes.find((lane) => lane.tool === "rattorney")
    assert.equal(rattorney?.status, "ok")
    // The lane asks the tool with its own read-only JSON command, and the id of the session
    // reaches it.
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

  it("skips the tool of the registry that is not installed on the machine", () => {
    writeStub("rattorney")
    // The registry names a tool that no stub stands for: the tool is not installed.
    removeStub("squirrelevant")
    writeRegistry(["rattorney", "squirrelevant"])

    const result = run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "skipped")
    assert.match(squirrelevant?.reason ?? "", /the tool is not installed on this machine/)
  })

  it("reports the tool that gives no answer instead of hiding it", () => {
    writeStub("rattorney")
    writeFailingStub("squirrelevant")
    writeRegistry(["rattorney", "squirrelevant"])

    const result = run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "failed")
    assert.match(squirrelevant?.reason ?? "", /exited with 3/)
    assert.equal(squirrelevant?.data, null)
  })

  it("reports the tool that answers with something else than JSON as failed", () => {
    writeStub("rattorney")
    writeTextStub("squirrelevant")
    writeRegistry(["rattorney", "squirrelevant"])

    const result = run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "failed")
    assert.match(squirrelevant?.reason ?? "", /not JSON/)
    assert.equal(squirrelevant?.data, null)
  })

  it("gives up on the tool that does not answer within the timeout", () => {
    writeStub("rattorney")
    writeHangingStub("squirrelevant")
    writeRegistry(["rattorney", "squirrelevant"])

    const result = run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(result.code, 0)

    const squirrelevant = lanesOf(result).find((lane) => lane.tool === "squirrelevant")
    assert.equal(squirrelevant?.status, "failed")
    assert.match(squirrelevant?.reason ?? "", /ETIMEDOUT/)
    assert.equal(squirrelevant?.data, null)
  })

  it("asks the tool of the session for a session and never for a trace", () => {
    // The stub leaves a mark when it is asked, so the test sees a tool that was never called.
    const mark = join(workDir, "attorney-was-asked")
    writeMarkingStub("rattorney", mark)
    writeRegistry(["rattorney"])

    const session = run(["session", "ses_one", "--dir", archives, "--siblings", "--json"])
    assert.equal(session.code, 0)
    assert.equal(existsSync(mark), true, "the tool answered the lane of the session")

    rmSync(mark, { force: true })
    const trace = run(["trace", "01JTRACE1", "--dir", archives, "--siblings", "--json"])
    assert.equal(trace.code, 0)

    const rattorney = lanesOf(trace).find((lane) => lane.tool === "rattorney")
    assert.equal(rattorney?.status, "skipped")
    assert.match(rattorney?.reason ?? "", /the lane answers for a session/)
    assert.equal(existsSync(mark), false, "the tool of the session was not asked for a trace")
  })

  it("asks no lane at all when the command line did not ask for them", () => {
    writeStub("rattorney")
    writeRegistry(["rattorney"])

    const result = run(["session", "ses_one", "--dir", archives, "--json"])
    assert.equal(result.code, 0)
    assert.equal(lanesOf(result).length, 0)
  })

  it("refuses the flag of the lanes on a command that has no lanes", () => {
    const result = run(["runs", "--dir", archives, "--siblings"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /^REFUSED: tracehound runs does not know the flag "--siblings"\.$/m)
  })
})
