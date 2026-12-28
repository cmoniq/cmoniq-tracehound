/**
 * The command line of the skill of tracehound: it installs the skill of the deck into the skill
 * folders of the IDEs, checks it against the deck and removes it again.
 */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { after, describe, it } from "node:test"
import { cmoniqToolsPath, readCmoniqToolsRegistry, upsertCmoniqToolEntry } from "@cmoniq/cmoniq-config"
import { idePluginSlot, isolatedIdeEnv, resolveInterfaceModulePath, skillAreaDir } from "@cmoniq/cmoniq-ide-adapter"
import { rizzplayPath } from "@cmoniq/cmoniq-rizzler"
import { runCli } from "../src/cli.js"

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

async function run(args: readonly string[]): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, ...ideEnv }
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

describe("the command line of the skill of tracehound", () => {
  it("installs the skill into the skill folder of the IDE", async () => {
    const result = await run(["install-skill", "--ide", "opencode"])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /written/)
    assert.equal(existsSync(skillFile), true)
  })

  it("says that the skill is in step with the machine", async () => {
    const result = await run(["check-skill", "--ide", "opencode"])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /in step/)
  })

  it("writes nothing when the command line asks for a dry run", async () => {
    const dry = await run(["remove-skill", "--ide", "opencode", "--dry-run"])
    assert.equal(dry.code, 0, dry.stderr)
    assert.equal(existsSync(skillFile), true)
  })

  it("removes the skill from the skill folder of the IDE", async () => {
    const result = await run(["remove-skill", "--ide", "opencode"])
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /removed/)
    assert.equal(existsSync(skillFile), false)
  })

  it("leaves with 1 when the skill is not there", async () => {
    const result = await run(["check-skill", "--ide", "opencode"])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /missing/)
  })

  it("answers with the report as JSON", async () => {
    await run(["install-skill", "--ide", "opencode"])
    const result = await run(["check-skill", "--ide", "opencode", "--json"])
    assert.equal(result.code, 0, result.stderr)
    const report = JSON.parse(result.stdout) as { upToDate: boolean; skills: string[] }
    assert.equal(report.upToDate, true)
    assert.deepEqual(report.skills, ["use-tracehound", "install-tracehound"])
  })

  it("refuses an IDE that is not one of the IDEs of the tool", async () => {
    const result = await run(["install-skill", "--ide", "emacs"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /REFUSED/)
    assert.match(result.stderr, /opencode/)
  })

  it("refuses the flag of the archives on a command that reads no archive", async () => {
    const result = await run(["install-skill", "--dir", "/tmp/archives"])
    assert.equal(result.code, 2)
    assert.match(result.stderr, /REFUSED/)
  })

  it("leaves the skills of the other tools alone", async () => {
    const other = join(skillFolder, "use-something-else", "SKILL.md")
    mkdirSync(dirname(other), { recursive: true })
    writeFileSync(other, "# the skill of another tool\n")
    await run(["install-skill", "--ide", "opencode"])
    await run(["remove-skill", "--ide", "opencode"])
    assert.equal(existsSync(other), true)
  })

  it("uninstalls skills and removes only the tracehound registry entry while respecting --dry-run", async () => {
    const registryPath = cmoniqToolsPath(ideEnv)
    upsertCmoniqToolEntry(registryPath, "other-tool", { package: "@cmoniq/cmoniq-other", enabled: true })

    const installed = await run(["install-skill", "--ide", "opencode"])
    assert.equal(installed.code, 0, installed.stderr)
    assert.equal(existsSync(skillFile), true)
    assert.ok(readCmoniqToolsRegistry(registryPath).tools["tracehound"])

    const dry = await run(["uninstall", "--dry-run", "--json"])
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

    const removed = await run(["uninstall", "--json"])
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

    const badFlag = await run(["uninstall", "--dir", "/tmp/archives"])
    assert.equal(badFlag.code, 2)
    assert.match(badFlag.stderr, /REFUSED/)

    const badIde = await run(["uninstall", "--ide", "opencode"])
    assert.equal(badIde.code, 2)
    assert.match(badIde.stderr, /REFUSED/)
  })

  it("installs, checks, and removes the tracehound rizzplay in the rizzplay store when rizzstructions serves the IDE", async () => {
    const governedHome = mkdtempSync(join(tmpdir(), "tracehound-skill-cli-rizzplay-"))
    try {
      const governedEnv = isolatedIdeEnv(governedHome)
      const registryPath = cmoniqToolsPath(governedEnv)
      const opencodeSkill = join(skillAreaDir("opencode", governedEnv), "use-tracehound", "SKILL.md")
      const storedRizzplay = rizzplayPath(governedEnv, "tracehound", "any")

      upsertCmoniqToolEntry(registryPath, "rizzstructions", {
        package: "@cmoniq/cmoniq-rizzstructions",
        enabled: true,
      })
      upsertCmoniqToolEntry(registryPath, "tracehound", {
        governedBy: "rizzstructions",
      })
      for (const file of idePluginSlot("opencode", resolveInterfaceModulePath(), governedEnv).files) {
        mkdirSync(dirname(file.path), { recursive: true })
        writeFileSync(file.path, file.content, "utf8")
      }

      const runGoverned = async (args: readonly string[]): Promise<CliRun> => {
        const env: NodeJS.ProcessEnv = { ...process.env, ...governedEnv }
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

      const installed = await runGoverned(["install-skill", "--ide", "opencode", "--json"])
      assert.equal(installed.code, 0, installed.stderr)
      assert.equal(existsSync(opencodeSkill), false)
      assert.equal(existsSync(storedRizzplay), true)

      const checkedOk = await runGoverned(["check-skill", "--ide", "opencode", "--json"])
      assert.equal(checkedOk.code, 0, checkedOk.stderr)
      assert.equal((JSON.parse(checkedOk.stdout) as { upToDate: boolean }).upToDate, true)

      rmSync(storedRizzplay, { force: true })
      const checkedMissing = await runGoverned(["check-skill", "--ide", "opencode", "--json"])
      assert.equal(checkedMissing.code, 1)
      const missingJson = JSON.parse(checkedMissing.stdout) as {
        upToDate: boolean
        rizzplays: Array<{ path: string; state: string }>
      }
      assert.equal(missingJson.upToDate, false)
      assert.deepEqual(missingJson.rizzplays, [{ path: storedRizzplay, state: "missing" }])

      const checkedMissingText = await runGoverned(["check-skill", "--ide", "opencode"])
      assert.equal(checkedMissingText.code, 1)
      assert.match(checkedMissingText.stderr, /rizzplay missing:/)
      assert.equal(checkedMissingText.stderr.includes(storedRizzplay), true)

      const reinstalled = await runGoverned(["install-skill", "--ide", "opencode", "--json"])
      assert.equal(reinstalled.code, 0, reinstalled.stderr)
      assert.equal(existsSync(storedRizzplay), true)

      const removed = await runGoverned(["remove-skill", "--ide", "opencode", "--json"])
      assert.equal(removed.code, 0, removed.stderr)
      const removeReport = JSON.parse(removed.stdout) as { removed: string[] }
      assert.ok(removeReport.removed.includes(storedRizzplay))
      assert.equal(existsSync(storedRizzplay), false)
    } finally {
      rmSync(governedHome, { recursive: true, force: true })
    }
  })
})
