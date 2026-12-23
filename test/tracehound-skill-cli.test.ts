/**
 * The command line of the skill of tracehound: it installs the skill of the deck into the skill
 * folders of the IDEs, checks it against the deck and removes it again.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { after, describe, it } from "node:test"
import { cmoniqToolsPath, readCmoniqToolsRegistry, upsertCmoniqToolEntry } from "@cmoniq/cmoniq-config"
import { isolatedIdeEnv, skillAreaDir } from "@cmoniq/cmoniq-ide-adapter"

const HERE = dirname(fileURLToPath(import.meta.url))
const CLI = resolve(HERE, "..", "src", "cli.js")

const home = mkdtempSync(join(tmpdir(), "tracehound-skill-cli-"))
// Every IDE of the machine lives in the folder of the test, whatever the shell pins.
const ideEnv = isolatedIdeEnv(home)
const skillFolder = skillAreaDir("opencode", ideEnv)
const skillFile = join(skillFolder, "use-tracehound", "SKILL.md")

after(() => {
  rmSync(home, { recursive: true, force: true })
})

interface CliRun {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

function run(args: readonly string[]): CliRun {
  const env: NodeJS.ProcessEnv = { ...process.env, ...ideEnv }
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
  return { code: result.status ?? -1, stdout: result.stdout, stderr: result.stderr }
}

describe("the command line of the skill of tracehound", () => {
  it("installs the skill into the skill folder of the IDE", () => {
    const result = run(["install-skill", "--ide", "opencode"])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /written/)
    assert.equal(existsSync(skillFile), true)
  })

  it("says that the skill is in step with the machine", () => {
    const result = run(["check-skill", "--ide", "opencode"])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /in step/)
  })

  it("writes nothing when the command line asks for a dry run", () => {
    const dry = run(["remove-skill", "--ide", "opencode", "--dry-run"])
    assert.equal(dry.code, 0, dry.stderr)
    assert.equal(existsSync(skillFile), true)
  })

  it("removes the skill from the skill folder of the IDE", () => {
    const result = run(["remove-skill", "--ide", "opencode"])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /removed/)
    assert.equal(existsSync(skillFile), false)
  })

  it("leaves with 1 when the skill is not there", () => {
    const result = run(["check-skill", "--ide", "opencode"])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /missing/)
  })

  it("answers with the report as JSON", () => {
    run(["install-skill", "--ide", "opencode"])
    const result = run(["check-skill", "--ide", "opencode", "--json"])
    assert.equal(result.code, 0, result.stderr)
    const report = JSON.parse(result.stdout) as { upToDate: boolean; skills: string[] }
    assert.equal(report.upToDate, true)
    assert.deepEqual(report.skills, ["use-tracehound", "install-tracehound"])
  })

  it("refuses an IDE that is not one of the IDEs of the tool", () => {
    const result = run(["install-skill", "--ide", "emacs"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /REFUSED/)
    assert.match(result.stderr, /opencode/)
  })

  it("refuses the flag of the archives on a command that reads no archive", () => {
    const result = run(["install-skill", "--dir", "/tmp/archives"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /REFUSED/)
  })

  it("leaves the skills of the other tools alone", () => {
    const other = join(skillFolder, "use-something-else", "SKILL.md")
    mkdirSync(dirname(other), { recursive: true })
    writeFileSync(other, "# the skill of another tool\n")
    run(["install-skill", "--ide", "opencode"])
    run(["remove-skill", "--ide", "opencode"])
    assert.equal(existsSync(other), true)
  })

  it("uninstalls skills and removes only the tracehound registry entry while respecting --dry-run", () => {
    const registryPath = cmoniqToolsPath(ideEnv)
    upsertCmoniqToolEntry(registryPath, "other-tool", { package: "@cmoniq/cmoniq-other", enabled: true })

    const installed = run(["install-skill", "--ide", "opencode"])
    assert.equal(installed.code, 0, installed.stderr)
    assert.equal(existsSync(skillFile), true)
    assert.ok(readCmoniqToolsRegistry(registryPath).tools["tracehound"])

    const dry = run(["uninstall", "--dry-run", "--json"])
    assert.equal(dry.code, 0, dry.stderr)
    const dryReport = JSON.parse(dry.stdout) as {
      ok: boolean
      dryRun: boolean
      registryRemoved: boolean
      purgeRequested: boolean
      purged: string[]
      removed: string[]
    }
    assert.equal(dryReport.ok, true)
    assert.equal(dryReport.dryRun, true)
    assert.equal(dryReport.registryRemoved, false)
    // Without the flag there is no purge to report, and tracehound keeps no configuration.
    assert.equal(dryReport.purgeRequested, false)
    assert.deepEqual(dryReport.purged, [])
    assert.ok(dryReport.removed.includes(skillFile))
    assert.equal(existsSync(skillFile), true)
    assert.ok(readCmoniqToolsRegistry(registryPath).tools["tracehound"])

    const removed = run(["uninstall", "--json"])
    assert.equal(removed.code, 0, removed.stderr)
    const report = JSON.parse(removed.stdout) as {
      ok: boolean
      dryRun: boolean
      registryRemoved: boolean
      purgeRequested: boolean
      purged: string[]
      removed: string[]
    }
    assert.equal(report.ok, true)
    assert.equal(report.dryRun, false)
    assert.equal(report.registryRemoved, true)
    assert.equal(report.purgeRequested, false)
    assert.deepEqual(report.purged, [])
    assert.ok(report.removed.includes(skillFile))
    assert.equal(existsSync(skillFile), false)
    const afterRegistry = readCmoniqToolsRegistry(registryPath)
    assert.equal(afterRegistry.tools["tracehound"], undefined)
    assert.deepEqual(afterRegistry.tools["other-tool"], { package: "@cmoniq/cmoniq-other", enabled: true })

    const badFlag = run(["uninstall", "--dir", "/tmp/archives"])
    assert.equal(badFlag.code, 2)
    assert.match(badFlag.stderr, /REFUSED/)

    const badIde = run(["uninstall", "--ide", "opencode"])
    assert.equal(badIde.code, 2)
    assert.match(badIde.stderr, /REFUSED/)
  })
})
