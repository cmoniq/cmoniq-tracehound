import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, it } from "node:test"
import { composeSiblingLanes, isOnPath } from "../src/siblings.js"

const tempDirs: string[] = []

function makeTempDir(prefix = "tracehound-win-cmd-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe("Windows .cmd shim execution in tracehound sibling lanes", { skip: process.platform !== "win32" }, () => {
  it("detects and executes .cmd sibling tools on PATH while ignoring extensionless POSIX stubs", () => {
    const root = makeTempDir()
    const binDir = join(root, "dir with spaces (1)")
    const toolsFile = join(root, "cmoniq-tools.json")
    mkdirSync(binDir, { recursive: true })

    writeFileSync(
      toolsFile,
      JSON.stringify({
        version: 1,
        tools: {
          rattorney: { enabled: true },
          squirrelevant: { enabled: true },
          reqcoon: { enabled: true },
          quotapus: { enabled: true },
        },
      }),
    )

    for (const tool of ["rattorney", "squirrelevant", "reqcoon", "quotapus"]) {
      writeFileSync(join(binDir, tool), "#!/bin/sh\nexit 99\n")
      writeFileSync(
        join(binDir, `fake-${tool}.js`),
        `process.stdout.write(JSON.stringify({ tool: ${JSON.stringify(tool)}, args: process.argv.slice(2) }) + '\\n');\n`,
      )
      writeFileSync(
        join(binDir, `${tool}.cmd`),
        `@ECHO OFF\r\n"${process.execPath}" "%~dp0\\fake-${tool}.js" %*\r\n`,
      )
    }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      CMONIQ_TOOLS_FILE: toolsFile,
      PATH: `${binDir};${process.env.SystemRoot ?? "C:\\Windows"}\\System32`,
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
    }

    assert.equal(isOnPath("rattorney", env), true)
    assert.equal(isOnPath("missing-sibling-tool", env), false)

    const results = composeSiblingLanes({ command: "session", id: "host:ses_win", env })
    assert.equal(results.length, 4)
    for (const lane of results) {
      assert.equal(lane.status, "ok", `${lane.tool} failed: ${lane.reason}`)
      assert.equal((lane.data as { tool?: string })?.tool, lane.tool)
    }
  })
})
