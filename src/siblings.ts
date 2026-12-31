/**
 * The lanes of the sibling tools: the read-only JSON answers of the tools that are installed on
 * this machine.
 *
 * A lane is the tool's own read-only command that answers with JSON, never its store: tracehound
 * reads the archives of cmon-logging and asks the other tools, it never opens a database of
 * another tool and never writes anything. A tool that is not installed is skipped, and a tool
 * that answers nothing is reported as failed - the lane never hides a missing answer behind an
 * empty one.
 */
import { accessSync, constants } from "node:fs"
import { delimiter, join } from "node:path"
import {
  cmoniqToolsPath,
  readCmoniqToolsRegistry,
  resolveWindowsExecutable,
  spawnSyncCommand,
} from "@cmoniq/cmoniq-config"
import { connectTo } from "@cmoniq/cmoniq-logging"

/** The path of the registry of the tools of the machine — the one of the config layer. */
export { cmoniqToolsPath }

/** The time a lane may take before it is given up on. */
export const LANE_TIMEOUT_MS = 5000

/** The most a lane may answer, so one silent tool cannot fill the result of a command. */
const LANE_MAX_BUFFER = 8 * 1024 * 1024

/** One lane: the tool and the read-only JSON command that answers for it. */
export interface SiblingLane {
  /** The name of the tool, the way it is called on the machine. */
  readonly tool: string
  /** The command of the tool, without the id of the session it answers for. */
  readonly command: readonly string[]
  /** True when the lane answers for one session and takes its id. */
  readonly sessionScoped: boolean
}

/**
 * The lanes of the sibling tools, in the order they are answered.
 *
 * Every lane asks the tool with the read-only command that answers with JSON: the attorney with
 * the state of the requests of the session, the other three with their own `--json` report.
 */
export const SIBLING_LANES: readonly SiblingLane[] = [
  { tool: "rattorney", command: ["request", "status", "--session"], sessionScoped: true },
  { tool: "squirrelevant", command: ["doctor", "--json"], sessionScoped: false },
  { tool: "reqcoon", command: ["report", "--json"], sessionScoped: false },
  { tool: "quotapus", command: ["limits", "--json"], sessionScoped: false },
]

/** The answer of one lane. */
export interface LaneResult {
  readonly tool: string
  /** `ok` when the tool answered, `skipped` when it was not asked, `failed` when it did not answer. */
  readonly status: "ok" | "skipped" | "failed"
  /** Why the lane was skipped or why it failed; null when the tool answered. */
  readonly reason: string | null
  readonly duration_ms: number
  /** The JSON of the tool; null when the lane was skipped or failed. */
  readonly data: unknown | null
}

/**
 * The tools the registry of the machine names.
 *
 * A registry that is absent names no tool: a machine without the registry has no sibling
 * lane. A registry that is there and cannot be read is a refusal and not an empty
 * registry — a broken registry is not a reason to guess which tools are installed.
 */
export function readInstalledTools(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const registry = readCmoniqToolsRegistry(cmoniqToolsPath(env))
  const names = new Set<string>()
  for (const [name, entry] of Object.entries(registry.tools)) {
    if (entry.enabled === false) continue
    names.add(name)
  }
  return names
}

/** True when the tool is on the PATH of the environment; a tool that is not there is not installed. */
export function isOnPath(tool: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (process.platform === "win32") {
    return resolveWindowsExecutable(tool, env) !== undefined
  }
  const path = env.PATH ?? ""
  for (const folder of path.split(delimiter)) {
    if (folder === "") continue
    try {
      accessSync(join(folder, tool), constants.X_OK)
      return true
    } catch {
      // The folder holds no tool of that name: the next folder may hold it.
    }
  }
  return false
}

/**
 * The session id of the attorney.
 *
 * The correlation key of a line carries the host of the machine before the session
 * (`dev-box:ses_abc`), and the attorney knows the session without the host.
 */
export function attorneySessionId(id: string): string {
  const separator = id.lastIndexOf(":")
  return separator === -1 ? id : id.slice(separator + 1)
}

/** The answer of the tool of a lane, or the reason why it gave no answer. */
type LaneOutcome =
  | { readonly ok: true; readonly data: unknown; readonly duration_ms: number }
  | { readonly ok: false; readonly reason: string; readonly duration_ms: number }

/** Runs the command of a lane and reads its JSON answer. */
function runLane(
  lane: SiblingLane,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number = LANE_TIMEOUT_MS,
): LaneOutcome {
  const started = Date.now()
  let result
  try {
    connectTo(lane.tool, "cli", ["rattorney", "squirrelevant", "reqcoon", "quotapus"])
    result = spawnSyncCommand(lane.tool, [...args], {
      encoding: "utf8",
      timeout: timeoutMs,
      maxBuffer: LANE_MAX_BUFFER,
      env: { ...env },
    })
  } catch (error) {
    const duration_ms = Date.now() - started
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
      duration_ms,
    }
  }
  const duration_ms = Date.now() - started

  if (result.error) {
    return { ok: false, reason: result.error.message, duration_ms }
  }
  if (result.status !== 0) {
    return { ok: false, reason: `the command of the tool exited with ${result.status}`, duration_ms }
  }
  try {
    return { ok: true, data: JSON.parse(result.stdout ?? ""), duration_ms }
  } catch {
    return { ok: false, reason: "the answer of the tool is not JSON", duration_ms }
  }
}

/** What a lane needs: the command of the command line and the id it reads. */
export interface LaneRequest {
  readonly command: "session" | "trace"
  readonly id: string
  readonly env: NodeJS.ProcessEnv
  /** Optional per-lane timeout override in milliseconds (defaults to `LANE_TIMEOUT_MS`). */
  readonly timeoutMs?: number
}

/**
 * The lanes of the sibling tools for one command.
 *
 * Every lane of the table is answered, and the ones that cannot be answered say why: a tool that
 * the registry of the machine does not name, a tool that is not installed, and a lane that
 * answers for another command than the one that was asked for.
 */
export function composeSiblingLanes(request: LaneRequest): LaneResult[] {
  const installed = readInstalledTools(request.env)
  const results: LaneResult[] = []

  for (const lane of SIBLING_LANES) {
    if (!installed.has(lane.tool)) {
      results.push({
        tool: lane.tool,
        status: "skipped",
        reason: "the registry of the machine does not name the tool",
        duration_ms: 0,
        data: null,
      })
      continue
    }
    if (!isOnPath(lane.tool, request.env)) {
      results.push({
        tool: lane.tool,
        status: "skipped",
        reason: "the tool is not installed on this machine",
        duration_ms: 0,
        data: null,
      })
      continue
    }
    if (lane.sessionScoped && request.command !== "session") {
      results.push({
        tool: lane.tool,
        status: "skipped",
        reason: "the lane answers for a session",
        duration_ms: 0,
        data: null,
      })
      continue
    }

    const args = lane.sessionScoped
      ? [...lane.command, attorneySessionId(request.id)]
      : [...lane.command]
    const outcome = runLane(lane, args, request.env, request.timeoutMs ?? LANE_TIMEOUT_MS)
    results.push({
      tool: lane.tool,
      status: outcome.ok ? "ok" : "failed",
      reason: outcome.ok ? null : outcome.reason,
      duration_ms: outcome.duration_ms,
      data: outcome.ok ? outcome.data : null,
    })
  }

  return results
}
