/**
 * Full 4-command lifecycle tests for tracehound: init, update, doctor --json, and uninstall --purge.
 *
 * The uninstall proves the report of the flag and that the archives of the machine survive it.
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))

function makeMachine() {
  const root = mkdtempSync(join(tmpdir(), "tracehound-lifecycle-"))
  const home = join(root, "home")
  const xdgConfig = join(home, ".config")
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    XDG_CONFIG_HOME: xdgConfig,
    XDG_STATE_HOME: join(home, ".local", "state"),
    CMONIQ_TOOLS_FILE: join(xdgConfig, "cmoniq", "cmoniq-tools.json"),
    CMON_LOG_DIR: join(root, "logs"),
  }
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true })
  // An archive of another tool: the uninstall of tracehound must never touch it.
  const archiveDir = join(root, "logs", "mytool")
  mkdirSync(archiveDir, { recursive: true })
  const archiveFile = join(archiveDir, "20260101_120000_000_mytool.log")
  writeFileSync(archiveFile, "2026-01-01T12:00:00.000Z INFO mytool started\n")
  return {
    root,
    env,
    archiveFile,
    registryPath: env.CMONIQ_TOOLS_FILE!,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  }
}

function run(env: NodeJS.ProcessEnv, args: readonly string[]) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env })
}

test("tracehound init, doctor --json, update, and uninstall --purge obey the 4-command contract", () => {
  const machine = makeMachine()
  try {
    const beforeDoctor = run(machine.env, ["doctor", "--ide", "claude-code", "--json"])
    assert.equal(beforeDoctor.status, 1)
    const beforePayload = JSON.parse(beforeDoctor.stdout) as {
      command: string
      ok: boolean
      checks: Array<{ name: string; ok: boolean; remediation?: string }>
    }
    assert.equal(beforePayload.command, "doctor")
    assert.equal(beforePayload.ok, false)
    assert.equal(beforePayload.checks.find((c) => c.name === "registry")?.remediation, "tracehound init --yes")

    const preview = run(machine.env, ["init", "--ide", "claude-code", "--json"])
    assert.equal(preview.status, 0, preview.stderr)
    assert.equal(existsSync(machine.registryPath), false, "init without --yes must not write registry")

    const init = run(machine.env, ["init", "--yes", "--ide", "claude-code", "--json"])
    assert.equal(init.status, 0, init.stderr)
    const initPayload = JSON.parse(init.stdout) as { command: string; applied: boolean }
    assert.equal(initPayload.command, "init")
    assert.equal(initPayload.applied, true)

    const registry = JSON.parse(readFileSync(machine.registryPath, "utf8")) as {
      tools: { tracehound?: { package?: string } }
    }
    assert.equal(registry.tools.tracehound?.package, "@cmoniq/cmoniq-tracehound")

    const doctorOk = run(machine.env, ["doctor", "--ide", "claude-code", "--json"])
    assert.equal(doctorOk.status, 0, doctorOk.stderr)
    assert.equal((JSON.parse(doctorOk.stdout) as { ok: boolean }).ok, true)

    const update = run(machine.env, ["update", "--ide", "claude-code", "--json"])
    assert.equal(update.status, 0, update.stderr)
    assert.equal((JSON.parse(update.stdout) as { command: string }).command, "update")

    const refusedIde = run(machine.env, ["uninstall", "--ide", "claude-code", "--json"])
    assert.equal(refusedIde.status, 2)

    const uninstall = run(machine.env, ["uninstall", "--purge", "--json"])
    assert.equal(uninstall.status, 0, uninstall.stderr)
    const report = JSON.parse(uninstall.stdout) as {
      ok: boolean
      purgeRequested: boolean
      purged: string[]
      registryRemoved: boolean
      removed: string[]
    }
    assert.equal(report.ok, true)
    // The flag of the uniform lifecycle reaches the report: tracehound keeps no configuration
    // of its own, so there is nothing to purge and the report says so.
    assert.equal(report.purgeRequested, true)
    assert.deepEqual(report.purged, [])
    assert.equal(report.registryRemoved, true)
    // Both skills of the deck are taken off the machine.
    assert.equal(report.removed.length, 2, report.removed.join(", "))
    const after = JSON.parse(readFileSync(machine.registryPath, "utf8")) as { tools: Record<string, unknown> }
    assert.equal(after.tools["tracehound"], undefined)
    // The archives of the machine stay untouched: the uninstall of a read-only tool never
    // touches the logs of cmon-logging.
    assert.equal(existsSync(machine.archiveFile), true, "the archive of the machine must survive the uninstall")
  } finally {
    machine.cleanup()
  }
})
