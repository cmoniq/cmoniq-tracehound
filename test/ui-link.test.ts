import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, it } from "node:test"
import { setCmoniqToolUi } from "@cmoniq/cmoniq-config"
import { runCli } from "../src/cli.js"

describe("tracehound CLI uiLink handoffs", () => {
  it("emits tracehound-pro uiLink on session/problems JSON when registered, omits when absent or anonymized export", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "tracehound-uilink-"))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const logDir = join(dir, "logs")
    mkdirSync(logDir, { recursive: true })
    writeFileSync(
      join(logDir, "demo.log"),
      [
        "2026-12-28 12:00:00.000+00:00 | INFO     | demo:run:1 | tester | started | event=app.start | cmon_trace=tr-7 | cmon_session=ses-99",
        "2026-12-28 12:00:01.000+00:00 | ERROR    | demo:run:1 | tester | boom | event=app.fail | cmon_trace=tr-7 | cmon_session=ses-99",
      ].join("\n") + "\n",
      "utf8",
    )

    const toolsFile = join(dir, "cmoniq-tools.json")
    setCmoniqToolUi(toolsFile, "tracehound-pro", {
      uiUrl: "http://127.0.0.1:4178/",
      uiLabel: "tracehound Pro",
      uiHealthPath: "/api/health",
    })

    const captureJson = async (args: string[], env: NodeJS.ProcessEnv): Promise<Record<string, unknown>> => {
      const chunks: string[] = []
      const origWrite = process.stdout.write.bind(process.stdout)
      process.stdout.write = ((chunk: unknown) => {
        chunks.push(String(chunk))
        return true
      }) as typeof process.stdout.write
      try {
        const code = await runCli(args, env)
        assert.equal(code, 0)
      } finally {
        process.stdout.write = origWrite
      }
      return JSON.parse(chunks.join("")) as Record<string, unknown>
    }

    const regEnv = { ...process.env, CMONIQ_TOOLS_FILE: toolsFile }
    const unregEnv = { ...process.env, CMONIQ_TOOLS_FILE: join(dir, "missing.json") }

    const sessionJson = await captureJson(["session", "ses-99", "--dir", logDir, "--json"], regEnv)
    assert.deepEqual(sessionJson.uiLink, {
      tool: "tracehound-pro",
      label: "Inspect session ses-99 in tracehound Pro",
      url: "http://127.0.0.1:4178/?embed=pane#view=timeline&by=session&id=ses-99",
      moment: "trace-timeline",
    })

    const problemsJson = await captureJson(["problems", "--dir", logDir, "--json"], regEnv)
    assert.equal((problemsJson.uiLink as { url: string }).url, "http://127.0.0.1:4178/?embed=pane")
    assert.equal((problemsJson.uiLink as { moment: string }).moment, "trace-triage")

    // Zero-PII anonymized export must never leak local tool URLs
    const exportJson = await captureJson(["export-diagnostics", "--anonymized", "--dir", logDir, "--json"], regEnv)
    assert.equal(exportJson.uiLink, undefined)

    // Unregistered environment omits uiLink
    const unregSession = await captureJson(["session", "ses-99", "--dir", logDir, "--json"], unregEnv)
    assert.equal(unregSession.uiLink, undefined)
  })
})
