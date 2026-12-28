/**
 * Pro extension seam tests for tracehound Free Core (SRQ-TRH-009).
 */
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { after, describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import { DEFAULT_TRACEHOUND_EXTENSION, loadTracehoundExtension } from "../src/index.js"
import { writeFixtureArchives } from "./fixture/archives.js"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const workDir = mkdtempSync(join(tmpdir(), "tracehound-extension-seam-"))
const archives = writeFixtureArchives(join(workDir, "archives"))

const validExtensionPath = join(workDir, "valid-extension.mjs")
writeFileSync(
  validExtensionPath,
  [
    "export function createTracehoundExtension() {",
    "  return {",
    "    name: 'stub-tracehound-pro',",
    "    commands: [",
    "      { name: 'diff', summary: 'Compare two runs, sessions, or traces side by side' },",
    "      { name: 'report', summary: 'Generate a shareable zero-PII diagnostic or diff report' },",
    "      { name: 'ui', summary: 'Start the read-only local Web UI with live SSE tailing' },",
    "    ],",
    "    async runCommand(context) {",
    "      context.logger.cprint('INFO', JSON.stringify({",
    "        extension: 'stub-tracehound-pro',",
    "        command: context.command,",
    "        args: context.args,",
    "        binName: context.binName,",
    "      }))",
    "      return context.args.includes('--fail') ? 1 : 0",
    "    },",
    "  }",
    "}",
  ].join("\n"),
  "utf8",
)

const throwingExtensionPath = join(workDir, "throwing-extension.mjs")
writeFileSync(throwingExtensionPath, 'throw new Error("simulated extension boom")\n', "utf8")

const missingTransitivePath = join(workDir, "missing-transitive-extension.mjs")
writeFileSync(missingTransitivePath, 'import "./definitely-does-not-exist-dep.mjs"\n', "utf8")

const noFactoryExtensionPath = join(workDir, "no-factory-extension.mjs")
writeFileSync(noFactoryExtensionPath, "export const version = 1\n", "utf8")

const badShapeExtensionPath = join(workDir, "bad-shape-extension.mjs")
writeFileSync(
  badShapeExtensionPath,
  "export function createTracehoundExtension() { return { name: '', commands: [] } }\n",
  "utf8",
)

after(() => {
  rmSync(workDir, { recursive: true, force: true })
})

function run(
  args: readonly string[],
  extraEnv: Record<string, string | undefined> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = { ...process.env, CMON_LOG_DIR: archives }
  for (const [key, value] of Object.entries(extraEnv)) {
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

describe("tracehound Pro extension seam (SRQ-TRH-009)", { concurrency: 4 }, () => {
  it("runs Free Core silently without nagging when no Pro extension is installed", async () => {
    const env = { TRACEHOUND_EXTENSION: "@cmoniq-pro/not-installed-fixture" }
    const [runs, help, ...refusals] = await Promise.all([
      run(["runs", "--dir", archives, "--json"], env),
      run(["--help"], env),
      ...(["diff", "report", "ui"] as const).map((command) => run([command], env)),
    ])
    assert.equal(runs.code, 0, runs.stderr)
    assert.doesNotMatch(runs.stderr, /WARNING:|Pro extension|tracehound-pro/i)
    assert.equal((JSON.parse(runs.stdout) as { count: number }).count, 3)

    assert.equal(help.code, 0, help.stderr)
    assert.doesNotMatch(help.stdout, /Pro commands:/)
    assert.doesNotMatch(help.stdout, /^\s+diff\s+/m)
    assert.doesNotMatch(help.stdout, /^\s+report\s+/m)
    assert.doesNotMatch(help.stdout, /^\s+ui\s+/m)

    for (const [i, command] of (["diff", "report", "ui"] as const).entries()) {
      const refused = refusals[i]!
      assert.equal(refused.code, 2, `${command} should exit 2 when extension absent`)
      assert.equal(refused.stdout, "")
      assert.match(refused.stderr, /^REFUSED:/m)
      assert.match(refused.stderr, /@cmoniq-pro\/tracehound-pro/)
      assert.match(refused.stderr, /The way out:/)
    }
  })

  it("disables extension loading cleanly when TRACEHOUND_EXTENSION is empty", async () => {
    const env = { TRACEHOUND_EXTENSION: "" }
    const [help, refused] = await Promise.all([
      run(["--help"], env),
      run(["diff", "ses_one", "ses_two"], env),
    ])
    assert.equal(help.code, 0, help.stderr)
    assert.doesNotMatch(help.stdout, /Pro commands:/)

    assert.equal(refused.code, 2)
    assert.equal(refused.stdout, "")
    assert.match(refused.stderr, /^REFUSED:/m)
    assert.match(refused.stderr, /disabled via TRACEHOUND_EXTENSION=""/)
    assert.match(refused.stderr, /The way out:/)
  })

  it("warns on stderr and keeps Free Core working while failing Pro commands with exit 1 when an extension throws or misses a dependency", async () => {
    const cases = [
      ["runtime throw", throwingExtensionPath, /simulated extension boom/],
      ["missing transitive import", missingTransitivePath, /definitely-does-not-exist-dep/],
      ["missing factory", noFactoryExtensionPath, /createTracehoundExtension/],
      ["invalid descriptor", badShapeExtensionPath, /invalid extension descriptor/],
    ] as const
    await Promise.all(
      cases.map(async ([label, brokenPath, expectedCause]) => {
        const env = { TRACEHOUND_EXTENSION: brokenPath }
        const [freeCore, proCmd] = await Promise.all([
          run(["runs", "--dir", archives, "--json"], env),
          run(["diff", "ses_one", "ses_two"], env),
        ])
        assert.equal(freeCore.code, 0, `${label}: Free Core must still succeed: ${freeCore.stderr}`)
        assert.match(freeCore.stderr, /WARNING:/)
        assert.match(freeCore.stderr, new RegExp(brokenPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))
        assert.match(freeCore.stderr, expectedCause)
        assert.equal((JSON.parse(freeCore.stdout) as { count: number }).count, 3)

        assert.equal(proCmd.code, 1, `${label}: Pro command must exit 1`)
        assert.equal(proCmd.stdout, "")
        assert.match(proCmd.stderr, /WARNING:/)
        assert.match(proCmd.stderr, /ERROR:/)
        assert.match(proCmd.stderr, expectedCause)
      }),
    )
  })

  it("advertises and dispatches diff, report, and ui when a valid extension is loaded without mutating archives", async () => {
    const env = { TRACEHOUND_EXTENSION: validExtensionPath }
    const beforeFiles = readdirSync(archives, { recursive: true }).sort()
    const commands = ["diff", "report", "ui"] as const
    const [help, failed, version, ...dispatchedRuns] = await Promise.all([
      run(["--help"], env),
      run(["diff", "--fail"], env),
      run(["--version"], env),
      ...commands.map((command) => run([command, "argA", "argB", "--json"], env)),
    ])

    assert.equal(help.code, 0, help.stderr)
    assert.match(help.stdout, /Pro commands:/)
    assert.match(help.stdout, /^\s+diff\s+Compare two runs/m)
    assert.match(help.stdout, /^\s+report\s+Generate a shareable zero-PII/m)
    assert.match(help.stdout, /^\s+ui\s+Start the read-only local Web UI/m)

    for (let i = 0; i < commands.length; i += 1) {
      const command = commands[i]!
      const dispatched = dispatchedRuns[i]!
      assert.equal(dispatched.code, 0, `${command} failed: ${dispatched.stderr}`)
      const payload = JSON.parse(dispatched.stdout) as {
        extension: string
        command: string
        args: string[]
        binName: string
      }
      assert.equal(payload.extension, "stub-tracehound-pro")
      assert.equal(payload.command, command)
      assert.deepEqual(payload.args, ["argA", "argB", "--json"])
      assert.equal(payload.binName, "tracehound")
    }

    assert.equal(failed.code, 1)
    assert.equal(version.code, 0)
    assert.equal(version.stderr, "")

    const afterFiles = readdirSync(archives, { recursive: true }).sort()
    assert.deepEqual(afterFiles, beforeFiles)
  })
})

function stubImportMissingBare(): {
  readonly tried: string[]
  readonly importModule: (specifier: string) => Promise<unknown>
} {
  const tried: string[] = []
  return {
    tried,
    async importModule(specifier: string): Promise<unknown> {
      tried.push(specifier)
      if (specifier.startsWith("file://")) return import(specifier)
      const err = new Error(`Cannot find package '${specifier}' imported from extension.js`) as NodeJS.ErrnoException
      err.code = "ERR_MODULE_NOT_FOUND"
      throw err
    },
  }
}

function writeTracehoundStub(filePath: string, name: string): string {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(
    filePath,
    `export function createTracehoundExtension() { return { name: ${JSON.stringify(name)}, commands: [{ name: "diff", summary: "diff" }], async runCommand() { return 0 } } }\n`,
    "utf8",
  )
  return filePath
}

describe("tracehound Pro extension fallback resolution (SRQ-TRH-009)", () => {
  it("loads tools['tracehound-pro'].extensionEntry from cmoniq-tools.json with tilde expansion before XDG fallback", async () => {
    const home = join(workDir, "th-home-reg")
    const regEntry = writeTracehoundStub(join(home, "pro-ext", "index.mjs"), "registry-tracehound-pro")
    const xdgData = join(workDir, "th-xdg-reg")
    writeTracehoundStub(join(xdgData, "cmoniq", "pro", "tracehound-pro", "dist", "src", "index.js"), "xdg-tracehound-pro")
    const toolsFile = join(workDir, "th-tools-reg.json")
    writeFileSync(
      toolsFile,
      JSON.stringify({ version: 1, tools: { "tracehound-pro": { extensionEntry: "~/pro-ext/index.mjs" } } }),
      "utf8",
    )

    const stub = stubImportMissingBare()
    const result = await loadTracehoundExtension(
      { HOME: home, XDG_DATA_HOME: xdgData, CMONIQ_TOOLS_FILE: toolsFile },
      undefined,
      undefined,
      { importModule: stub.importModule },
    )
    assert.equal(result.status, "loaded")
    if (result.status === "loaded") {
      assert.equal(result.extension.name, "registry-tracehound-pro")
      assert.equal(result.specifier, regEntry)
    }
    assert.deepEqual(stub.tried, [DEFAULT_TRACEHOUND_EXTENSION, `file://${regEntry}`])
  })

  it("ignores relative or missing registry entries and falls back to XDG pro dir (dist/src/index.js and package.json main)", async () => {
    const xdgDefault = join(workDir, "th-xdg-default")
    writeTracehoundStub(join(xdgDefault, "cmoniq", "pro", "tracehound-pro", "dist", "src", "index.js"), "xdg-default-th")
    const badTools = join(workDir, "th-tools-relative.json")
    writeFileSync(
      badTools,
      JSON.stringify({ version: 1, tools: { "tracehound-pro": { extensionEntry: "./relative/evil.mjs" } } }),
      "utf8",
    )

    const loadedDefault = await loadTracehoundExtension(
      { HOME: workDir, XDG_DATA_HOME: xdgDefault, CMONIQ_TOOLS_FILE: badTools },
      undefined,
      undefined,
      { importModule: stubImportMissingBare().importModule },
    )
    assert.equal(loadedDefault.status, "loaded")
    if (loadedDefault.status === "loaded") assert.equal(loadedDefault.extension.name, "xdg-default-th")

    const xdgMain = join(workDir, "th-xdg-main")
    const proDir = join(xdgMain, "cmoniq", "pro", "tracehound-pro")
    writeTracehoundStub(join(proDir, "lib", "entry.mjs"), "xdg-main-th")
    writeFileSync(join(proDir, "package.json"), JSON.stringify({ main: "./lib/entry.mjs" }), "utf8")

    const loadedMain = await loadTracehoundExtension(
      { HOME: workDir, XDG_DATA_HOME: xdgMain, CMONIQ_TOOLS_FILE: join(workDir, "th-missing.json") },
      undefined,
      undefined,
      { importModule: stubImportMissingBare().importModule },
    )
    assert.equal(loadedMain.status, "loaded")
    if (loadedMain.status === "loaded") assert.equal(loadedMain.extension.name, "xdg-main-th")
  })

  it("rejects package.json main escaping XDG pro dir, suppresses fallbacks on explicit TRACEHOUND_EXTENSION, and stops on broken registry entry", async () => {
    writeTracehoundStub(join(workDir, "th-escaped.mjs"), "escaped-evil")
    const xdgEscape = join(workDir, "th-xdg-escape")
    const proDir = join(xdgEscape, "cmoniq", "pro", "tracehound-pro")
    mkdirSync(proDir, { recursive: true })
    writeFileSync(join(proDir, "package.json"), JSON.stringify({ main: "../../../../th-escaped.mjs" }), "utf8")

    const escaped = await loadTracehoundExtension(
      { HOME: workDir, XDG_DATA_HOME: xdgEscape, CMONIQ_TOOLS_FILE: join(workDir, "th-none.json") },
      undefined,
      undefined,
      { importModule: stubImportMissingBare().importModule },
    )
    assert.equal(escaped.status, "absent")

    const xdgValid = join(workDir, "th-xdg-valid")
    writeTracehoundStub(join(xdgValid, "cmoniq", "pro", "tracehound-pro", "dist", "src", "index.js"), "should-not-load")

    const disabled = await loadTracehoundExtension(
      { HOME: workDir, XDG_DATA_HOME: xdgValid, TRACEHOUND_EXTENSION: "" },
      undefined,
      undefined,
      { importModule: stubImportMissingBare().importModule },
    )
    assert.deepEqual(disabled, { status: "absent", specifier: null })

    const explicitMissing = await loadTracehoundExtension(
      { HOME: workDir, XDG_DATA_HOME: xdgValid, TRACEHOUND_EXTENSION: "@cmoniq-pro/explicit-missing" },
      undefined,
      undefined,
      { importModule: stubImportMissingBare().importModule },
    )
    assert.deepEqual(explicitMissing, { status: "absent", specifier: "@cmoniq-pro/explicit-missing" })

    const toolsBroken = join(workDir, "th-tools-broken.json")
    writeFileSync(
      toolsBroken,
      JSON.stringify({ version: 1, tools: { "tracehound-pro": { extensionEntry: throwingExtensionPath } } }),
      "utf8",
    )
    const broken = await loadTracehoundExtension(
      { HOME: workDir, XDG_DATA_HOME: xdgValid, CMONIQ_TOOLS_FILE: toolsBroken },
      undefined,
      undefined,
      { importModule: stubImportMissingBare().importModule },
    )
    assert.equal(broken.status, "invalid")
    if (broken.status === "invalid") assert.match(broken.reason, /simulated extension boom/)
  })
})
