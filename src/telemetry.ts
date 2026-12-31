/**
 * Telemetry and feedback CLI handlers and fail-open lifecycle telemetry wiring for tracehound (SRQ-TRH-008).
 */
import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  clearInstallIdIfLastToolPurged,
  finalizeToolCliTelemetry,
  maybeDispatchToolDailyPulse,
  maybeDispatchToolUninstallPulse,
  readTelemetryDoctorStatus,
  recordToolUsageActivity,
  runFeedbackCliCommand,
  runTelemetryCliCommand,
  type PulseSendResult,
  type TelemetryDoctorStatus,
  type TelemetryFetch,
  type ToolTelemetryIdentity,
} from "@cmoniq/cmoniq-config"
import { collectProblemEventCounts, redactText, type Logger } from "@cmoniq/cmoniq-logging"

const TOOL_NAME = "tracehound"
// Anonymized exports and shareable reports must never make any network call (SRQ-TRH-005, SRQ-TRH-011),
// so CLI telemetry finalization skips them even when dailyPulse is enabled.
const SKIP_CLI_TELEMETRY = new Set([
  "telemetry",
  "feedback",
  "uninstall",
  "export-diagnostics",
  "map-layer",
  "report",
  "help",
  "--help",
  "-h",
  "version",
  "--version",
  "-V",
])

function readTracehoundVersion(): string {
  try {
    const manifestPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../package.json")
    const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { version?: unknown }
    return typeof parsed.version === "string" && parsed.version.trim() !== "" ? parsed.version.trim() : "0.0.0"
  } catch {
    return "0.0.0"
  }
}

const TRACEHOUND_VERSION = readTracehoundVersion()

export const tracehoundTelemetryIdentity: ToolTelemetryIdentity = {
  tool: TOOL_NAME,
  version: TRACEHOUND_VERSION,
  collectProblemStats: ({ env, now }) => collectProblemEventCounts({ env, now }),
}

export interface TracehoundTelemetryCliOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly baseUrl?: string
  readonly now?: Date | string
  readonly fetchImpl?: TelemetryFetch
  readonly generateId?: () => string
  readonly logger?: Logger
}

export function readTracehoundTelemetryStatus(env: NodeJS.ProcessEnv = process.env): TelemetryDoctorStatus {
  return readTelemetryDoctorStatus(env)
}

function writeOut(text: string, logger?: Logger): void {
  if (logger) logger.cprint("INFO", text)
  else process.stdout.write(`${text}\n`)
}

function writeErr(message: string, event: string, logger?: Logger): void {
  if (logger) logger.error(message, { event })
  else process.stderr.write(`${message}\n`)
}

export function runTracehoundTelemetryCommand(
  args: readonly string[],
  options: TracehoundTelemetryCliOptions = {},
): number {
  const env = options.env ?? process.env
  try {
    const problemSummary = collectProblemEventCounts({ env, now: options.now })
    const result = runTelemetryCliCommand(args, {
      tool: TOOL_NAME,
      version: TRACEHOUND_VERSION,
      env,
      baseUrl: options.baseUrl,
      now: options.now,
      topProblemEvents: problemSummary.topProblemEvents,
      generateId: options.generateId,
    })
    writeOut(result.text, options.logger)
    return 0
  } catch (err) {
    writeErr(err instanceof Error ? err.message : String(err), "tracehound.telemetry.refused", options.logger)
    return 2
  }
}

export async function runTracehoundFeedbackCommand(
  args: readonly string[],
  options: TracehoundTelemetryCliOptions = {},
): Promise<number> {
  const env = options.env ?? process.env
  try {
    const result = await runFeedbackCliCommand(args, {
      tool: TOOL_NAME,
      version: TRACEHOUND_VERSION,
      redact: redactText,
      env,
      baseUrl: options.baseUrl,
      fetchImpl: options.fetchImpl,
    })
    writeOut(result.text, options.logger)
    return 0
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    writeErr(message, "tracehound.feedback.refused", options.logger)
    return message.startsWith("ERROR:") ? 1 : 2
  }
}

export async function maybeDispatchTracehoundDailyPulse(
  options: TracehoundTelemetryCliOptions = {},
): Promise<PulseSendResult> {
  return maybeDispatchToolDailyPulse(tracehoundTelemetryIdentity, options)
}

export async function maybeDispatchTracehoundUninstallPulse(
  options: TracehoundTelemetryCliOptions = {},
): Promise<PulseSendResult> {
  return maybeDispatchToolUninstallPulse(tracehoundTelemetryIdentity, options)
}

export function clearTracehoundInstallIdIfLastPurged(env: NodeJS.ProcessEnv = process.env): void {
  clearInstallIdIfLastToolPurged(env)
}

export function recordTracehoundUsage(input: {
  readonly env?: NodeJS.ProcessEnv
  readonly now?: Date | string
  readonly runs?: number
  readonly errors?: number
  readonly refusals?: number
}): void {
  recordToolUsageActivity({ tool: TOOL_NAME, version: TRACEHOUND_VERSION, ...input })
}

export function finalizeTracehoundCliTelemetry(
  argv: readonly string[],
  exitCode: number,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const cmd = argv[0] ?? ""
  if (cmd === "" || SKIP_CLI_TELEMETRY.has(cmd)) return
  finalizeToolCliTelemetry(tracehoundTelemetryIdentity, argv, exitCode, env)
}
