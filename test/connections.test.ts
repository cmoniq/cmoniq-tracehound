import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import test from "node:test"
import { execFileSync } from "node:child_process"
import type { ConnectionData } from "@cmoniq/cmoniq-config"
import type { MapOverlay } from "@cmoniq/cmoniq-map"
import {
  EXIT_USAGE,
  defaultConnectionsDir,
  inspectConnections,
  renderConnections,
  runCli,
  type ConnectionsResult,
} from "../src/index.js"

/**
 * TST-TRH-018: `tracehound connections [--since <window>] [--json]` compares recorded
 * cmon-logging connection files against the shared interface map (matching by part, Pro alias,
 * or address) and lists unrecorded declaration-proven `here` connections.
 */

function writeRecorded(dir: string, entry: { from: string; to: string; type: string; at: string }): void {
  mkdirSync(dir, { recursive: true })
  const name = [entry.from, entry.to, entry.type].map(encodeURIComponent).join(",")
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(entry))
}

function makeConnectionData(options: {
  readonly installedTools: readonly string[]
  readonly extensionMap?: MapOverlay | null
  readonly extensionState?: "loaded" | "absent" | "invalid"
}): ConnectionData {
  const state = options.extensionState ?? (options.extensionMap ? "loaded" : "absent")
  return {
    installedTools: options.installedTools,
    machineAddresses: ["127.0.0.1", "::1"],
    env: {},
    extension:
      state === "loaded"
        ? { state: "loaded", map: (options.extensionMap ?? {}) as unknown as Readonly<Record<string, unknown>> }
        : state === "invalid"
          ? { state: "invalid", map: null, reason: "invalid_json" }
          : { state: "absent", map: null },
    readFile: () => ({ state: "missing" }),
  }
}

test("TST-TRH-018: matches recorded connections by part, Pro alias, and address, and lists only unrecorded here declarations", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "trh-conn-state-"))
  try {
    const connDir = defaultConnectionsDir({ XDG_STATE_HOME: stateDir })
    const now = new Date("2026-12-30T18:00:00.000Z")
    const recent = new Date(now.getTime() - 10 * 60 * 1000).toISOString()
    const old = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString()

    // 1. Part-name match (here, recent)
    writeRecorded(connDir, { from: "rattorney", to: "reqcoon", type: "cli", at: recent })
    // 2. Pro-package alias match (quotapus-pro -> rattorney matches quotapus -> rattorney)
    writeRecorded(connDir, { from: "quotapus-pro", to: "rattorney", type: "cli", at: recent })
    // 3. Address match via loopback equivalence against recommended setting (localhost:8791 == 127.0.0.1:8791)
    writeRecorded(connDir, { from: "squirrelevant", to: "http://localhost:8791", type: "http", at: recent })
    // 4. Address match against tools-registry uiUrl (wotter -> reqcoon http)
    writeRecorded(connDir, { from: "wotter", to: "http://127.0.0.1:4173", type: "http", at: recent })
    // 5. Personal extension address match (elsewhere)
    writeRecorded(connDir, { from: "rattorney", to: "http://198.51.100.1:8787", type: "http", at: recent })
    // 6. Unmapped unknown address
    writeRecorded(connDir, { from: "squirrelevant", to: "http://192.0.2.99:9999", type: "http", at: recent })
    // 7. Old recorded call (outside 24h window)
    writeRecorded(connDir, { from: "rattorney", to: "quotapus", type: "http", at: old })

    const extensionMap: MapOverlay = {
      tools: {
        components: [{ id: "remote-store", scope: "personal", at: "http://198.51.100.1:8787" }],
        interfaces: [
          {
            from: "rattorney",
            to: "remote-store",
            type: "http",
            at: "http://198.51.100.1:8787",
            settings: [{ env: "REMOTE_STORE_URL", value: "http://198.51.100.1:8787" }],
          },
        ],
      },
    }

    // Installed subset: rattorney, reqcoon, quotapus, squirrelevant, wotter (reqflect NOT installed).
    const data = makeConnectionData({
      installedTools: ["rattorney", "reqcoon", "quotapus", "squirrelevant", "wotter"],
      extensionMap,
    })
    const uiUrls = { reqcoon: "http://127.0.0.1:4173" }

    // Without --since: all 7 recorded entries are returned.
    const all = inspectConnections({
      connectionsDir: connDir,
      connectionData: data,
      uiUrls,
      since: null,
    })
    assert.equal(all.recorded.length, 7)

    const findRec = (from: string, to: string, type: string) =>
      all.recorded.find((r) => r.from === from && r.to === to && r.type === type)

    assert.equal(findRec("rattorney", "reqcoon", "cli")?.mapped, true)
    assert.equal(findRec("rattorney", "reqcoon", "cli")?.place, "here")
    assert.equal(findRec("quotapus-pro", "rattorney", "cli")?.mapped, true)
    assert.equal(findRec("quotapus-pro", "rattorney", "cli")?.place, "here")

    const sqToQ = findRec("squirrelevant", "http://localhost:8791", "http")
    assert.equal(sqToQ?.mapped, true)
    assert.equal(sqToQ?.place, "here")
    assert.equal(sqToQ?.mappedTo, "quotapus")

    const wotToReq = findRec("wotter", "http://127.0.0.1:4173", "http")
    assert.equal(wotToReq?.mapped, true)
    assert.equal(wotToReq?.place, "here")
    assert.equal(wotToReq?.mappedTo, "reqcoon")

    const remote = findRec("rattorney", "http://198.51.100.1:8787", "http")
    assert.equal(remote?.mapped, true)
    assert.equal(remote?.place, "elsewhere")
    assert.equal(remote?.mappedTo, "remote-store")

    const unknown = findRec("squirrelevant", "http://192.0.2.99:9999", "http")
    assert.equal(unknown?.mapped, false)
    assert.equal(unknown?.place, undefined)

    // Recorded connections must NOT appear in unrecorded.
    assert.equal(
      all.unrecorded.some((u) => u.from === "rattorney" && u.to === "reqcoon" && u.type === "cli"),
      false,
    )
    assert.equal(
      all.unrecorded.some((u) => u.from === "quotapus" && u.to === "rattorney" && u.type === "cli"),
      false,
    )
    assert.equal(
      all.unrecorded.some((u) => u.from === "squirrelevant" && u.to === "quotapus" && u.type === "http"),
      false,
    )
    assert.equal(
      all.unrecorded.some((u) => u.from === "rattorney" && u.to === "quotapus" && u.type === "http"),
      false,
    )

    // Unrecorded MUST include declaration-proven `here` connections that were not recorded (e.g. wotter -> rattorney cli).
    assert.ok(
      all.unrecorded.some((u) => u.from === "wotter" && u.to === "rattorney" && u.type === "cli" && u.place === "here"),
    )

    // Unrecorded MUST exclude non-declaration proofs (hook, mcp, to logs, from registry, neutral callers, personal quotes)
    // and uninstalled connections (reqflect is not installed).
    for (const u of all.unrecorded) {
      assert.equal(u.place, "here")
      assert.notEqual(u.type, "hook")
      assert.notEqual(u.type, "mcp")
      assert.notEqual(u.from, "registry")
      assert.notEqual(u.from, "user")
      assert.notEqual(u.from, "agents")
      assert.notEqual(u.to, "logs")
      assert.notEqual(u.to, "remote-store")
      assert.notEqual(u.to, "reqflect")
    }

    // With --since 24h: old rattorney -> quotapus http drops out of recorded and reappears in unrecorded!
    const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const windowed = inspectConnections({
      connectionsDir: connDir,
      connectionData: data,
      uiUrls,
      since: cutoff,
    })
    assert.equal(windowed.recorded.length, 6)
    assert.equal(
      windowed.recorded.some((r) => r.from === "rattorney" && r.to === "quotapus" && r.type === "http"),
      false,
    )
    assert.ok(
      windowed.unrecorded.some((u) => u.from === "rattorney" && u.to === "quotapus" && u.type === "http"),
    )

    const text = renderConnections(windowed)
    assert.match(text, /connections: 6 recorded/)
    assert.match(text, /squirrelevant -> http:\/\/localhost:8791\s+http\s+mapped \(here\) -> quotapus/)
    assert.match(text, /squirrelevant -> http:\/\/192\.0\.2\.99:9999\s+http\s+unmapped/)
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
})

test("TST-TRH-018: CLI `tracehound connections --since --json` works read-only and refuses bad --since", async () => {
  const root = mkdtempSync(join(tmpdir(), "trh-conn-cli-"))
  const binDir = join(root, "bin")
  const configDir = join(root, "config")
  const stateDir = join(root, "state")
  const logDir = join(root, "logs")
  try {
    mkdirSync(binDir, { recursive: true })
    mkdirSync(join(configDir, "cmoniq"), { recursive: true })
    for (const tool of ["rattorney", "reqcoon"]) {
      const binPath = join(binDir, tool)
      writeFileSync(binPath, "#!/bin/sh\nexit 0\n")
      chmodSync(binPath, 0o755)
    }
    writeFileSync(
      join(configDir, "cmoniq", "cmoniq-tools.json"),
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { package: "@cmoniq/cmoniq-rattorney", enabled: true },
          reqcoon: { package: "@cmoniq/cmoniq-reqcoon", enabled: true },
        },
      }),
    )
    // Broken personal extension must not fail `tracehound connections` and must not leak its text.
    const secretText = "PRIVATE_DO_NOT_LEAK_TOKEN"
    writeFileSync(join(configDir, "cmoniq", "map.json"), `{ broken ${secretText}`)

    const connDir = join(stateDir, "cmoniq", "connections")
    const recent = new Date().toISOString()
    writeRecorded(connDir, { from: "rattorney", to: "reqcoon", type: "cli", at: recent })

    const cliPath = join(process.cwd(), "dist", "src", "cli.js")
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      XDG_CONFIG_HOME: configDir,
      XDG_STATE_HOME: stateDir,
      CMON_LOG_DIR: logDir,
      CMONIQ_MAP_FILE: join(configDir, "cmoniq", "map.json"),
      PATH: `${binDir}${delimiter}${process.env.PATH ?? ""}`,
    }

    const stdout = execFileSync(process.execPath, [cliPath, "connections", "--since", "24h", "--json"], {
      env,
      encoding: "utf8",
    })
    assert.ok(!stdout.includes(secretText), "invalid personal extension text must never leak")
    const parsed = JSON.parse(stdout) as ConnectionsResult
    assert.equal(parsed.command, "connections")
    assert.equal(parsed.extension.state, "invalid")
    assert.equal(parsed.extension.reason, "invalid_json")
    assert.equal(parsed.recorded.length, 1)
    assert.equal(parsed.recorded[0]?.from, "rattorney")
    assert.equal(parsed.recorded[0]?.to, "reqcoon")
    assert.equal(parsed.recorded[0]?.mapped, true)
    assert.equal(parsed.recorded[0]?.place, "here")
    assert.equal(existsSync(logDir), false, "read-only connections query must not create a log archive")

    // Bad --since exits with usage refusal (2).
    const badCode = await runCli(["connections", "--since", "not-a-window"], env)
    assert.equal(badCode, EXIT_USAGE)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
