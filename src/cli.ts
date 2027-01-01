#!/usr/bin/env node
/**
 * The command line of tracehound.
 *
 * The result of a command goes to stdout (as JSON with `--json`), the diagnostics and the
 * refusals go to stderr, and the run itself is logged through cmon-logging.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { xdgStateHome } from "@cmoniq/cmoniq-config"
import { createLogger, type Logger } from "@cmoniq/cmoniq-logging"
import { runMapLayerCliCommand } from "./activity-map-cli.js"
import { isProCommand, loadTracehoundExtension } from "./extension.js"
import { runConnectionsCommand } from "./connections-command.js"
import { parseCommandLine, type TracehoundOptions } from "./options.js"
import type { LinesResult, QueryResult } from "./queries.js"
import { RedactorFailure } from "./diagnostics.js"
import {
  badSinceRefusal,
  brokenProExtensionRefusal,
  missingAnonymizedRefusal,
  missingDirRefusal,
  missingProExtensionRefusal,
  redactorFailureRefusal,
  unreadableDirRefusal,
  unknownIdeRefusal,
} from "./refusals.js"
import {
  doctorTracehound,
  initTracehound,
  renderDoctor,
  renderInit,
  renderUpdate,
  updateTracehound,
} from "./lifecycle.js"
import { renderJson, renderText } from "./report.js"
import {
  checkTracehoundSkills,
  installTracehoundSkills,
  removeTracehoundSkills,
  renderSkillCheck,
  renderSkillInstall,
  renderSkillRemove,
  renderUninstall,
  uninstallTracehound,
  type SkillCommandInput,
} from "./skills.js"
import { AGENTIC_IDES } from "@cmoniq/cmoniq-ide-adapter"
import { composeSiblingLanes, type LaneResult } from "./siblings.js"
import { executeStreamingQuery, type StreamQueryOutcome } from "./stream-queries.js"
import {
  finalizeTracehoundCliTelemetry,
  maybeDispatchTracehoundUninstallPulse,
  runTracehoundFeedbackCommand,
  runTracehoundTelemetryCommand,
} from "./telemetry.js"
import { parseSince } from "./time-window.js"
import { buildTracehoundUiLink } from "./ui-link.js"
import { commandUsage, rootUsage } from "./usage.js"
import { refuseUnknownId } from "./unknown-id-refusal.js"

/** The exit code of a command line that was used wrongly. */
export const EXIT_USAGE = 2

/** The exit code of a command that could not do what it was asked to do. */
export const EXIT_FAILED = 1

/**
 * The folder with the archives when the command line names none.
 *
 * The state root of the machine is the place of the convention, so the archives of
 * cmon-logging sit where every other tool of the ecosystem keeps its own state.
 */
export function defaultArchiveRoot(env: NodeJS.ProcessEnv): string {
  const fromEnv = env.CMON_LOG_DIR?.trim()
  if (fromEnv) return fromEnv
  return join(xdgStateHome(env), "cmon-logging")
}

/** Refuses the command line: the verdict on stderr, the exit code that agrees with it. */
function refuse(logger: Logger, message: string): number {
  logger.error(message, { event: "tracehound.cli.refused" })
  logger.close(EXIT_USAGE)
  return EXIT_USAGE
}

/** The command could not do what it was asked: the verdict on stderr, the exit code that agrees with it. */
function fail(logger: Logger, message: string): number {
  logger.error(message, { event: "tracehound.run.failed" })
  logger.close(EXIT_FAILED)
  return EXIT_FAILED
}

/**
 * The refusal of a registry of the tools of the machine that cannot be read.
 *
 * A broken registry names no tool, and a run that answered with the tools of a broken
 * registry would answer with a guess.
 */
function registryRefusal(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)
  return `REFUSED: the registry of the tools of the machine cannot be read.\n${message}`
}

/** Attaches composed sibling lanes to a session or trace result. */
function attachLanes(result: QueryResult, lanes: readonly LaneResult[] | undefined): QueryResult {
  if (lanes === undefined) return result
  return { ...(result as LinesResult), lanes }
}

const SKILL_COMMANDS = new Set([
  "init",
  "update",
  "doctor",
  "install-skill",
  "check-skill",
  "remove-skill",
  "uninstall",
] as const)
type SkillCommandName = typeof SKILL_COMMANDS extends Set<infer T> ? T : never

async function runSkillCommand(
  command: SkillCommandName,
  options: TracehoundOptions,
  env: NodeJS.ProcessEnv,
  logger: Logger,
): Promise<number> {
  const ide = options.ide === undefined ? undefined : AGENTIC_IDES.find((id) => id === options.ide)
  if (options.ide !== undefined && ide === undefined) {
    return refuse(logger, unknownIdeRefusal(options.ide))
  }

  const input: SkillCommandInput = {
    ...(ide === undefined ? {} : { ide }),
    ...(options.dryRun ? { dryRun: true } : {}),
    env,
  }

  logger.info("the command line of tracehound was called.", {
    event: command === "uninstall" ? "tracehound.uninstall.started" : "tracehound.skills.started",
    command,
    ide: ide ?? "",
  })

  try {
    if (command === "init") {
      const report = initTracehound({ ...input, yes: options.yes })
      logger.cprint("INFO", options.json ? JSON.stringify(report, null, 2) : renderInit(report))
      logger.close(0)
      return 0
    }
    if (command === "update") {
      const report = updateTracehound(input)
      logger.cprint("INFO", options.json ? JSON.stringify(report, null, 2) : renderUpdate(report))
      logger.close(0)
      return 0
    }
    if (command === "doctor") {
      const report = doctorTracehound({
        ...(options.dir === undefined ? {} : { dir: options.dir }),
        ...(ide === undefined ? {} : { ide }),
        env,
      })
      logger.cprint("INFO", options.json ? JSON.stringify(report, null, 2) : renderDoctor(report))
      logger.close(report.ok ? 0 : EXIT_FAILED)
      return report.ok ? 0 : EXIT_FAILED
    }
    if (command === "install-skill") {
      const report = installTracehoundSkills(input)
      logger.cprint("INFO", options.json ? JSON.stringify(report, null, 2) : renderSkillInstall(report))
      logger.close(0)
      return 0
    }
    if (command === "check-skill") {
      const report = checkTracehoundSkills(input)
      if (options.json) logger.cprint("INFO", JSON.stringify(report, null, 2))
      else if (report.upToDate) logger.cprint("INFO", renderSkillCheck(report))
      else logger.error(renderSkillCheck(report), { event: "tracehound.skills.outdated" })
      logger.close(report.upToDate ? 0 : EXIT_FAILED)
      return report.upToDate ? 0 : EXIT_FAILED
    }
    if (command === "uninstall") {
      if (!options.dryRun) {
        await maybeDispatchTracehoundUninstallPulse({ env })
      }
      const report = uninstallTracehound({
        ...input,
        ...(options.purge ? { purge: true } : {}),
      })
      logger.cprint("INFO", options.json ? JSON.stringify(report, null, 2) : renderUninstall(report))
      logger.close(0)
      return 0
    }
    const report = removeTracehoundSkills(input)
    logger.cprint("INFO", options.json ? JSON.stringify(report, null, 2) : renderSkillRemove(report))
    logger.close(0)
    return 0
  } catch (cause) {
    return fail(logger, cause instanceof Error ? cause.message : String(cause))
  }
}

/**
 * Runs one command of tracehound and answers with its exit code.
 *
 * The exit code is 0 for a result, 2 for a command line that was used wrongly.
 */
/** Package version read from package.json (one source per fact). */
function packageVersion(): string {
  const manifestPath = resolve(dirname(fileURLToPath(import.meta.url)), "../../package.json")
  const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { version?: unknown }
  return typeof parsed.version === "string" && parsed.version.trim() !== "" ? parsed.version.trim() : "0.0.0"
}

const MUTATING_COMMANDS = new Set(["init", "update", "install-skill", "remove-skill", "uninstall"])

export async function runCli(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const first = argv[0]
  if ((first === "--version" || first === "-V") && argv.length === 1) {
    const logger = createLogger({ name: "tracehound", env, consolePrefix: false, file: false })
    logger.cprint("INFO", packageVersion())
    logger.close(0)
    return 0
  }

  // Pro commands (diff, report, ui) always run read-only with file:false logging (SRQ-TRH-009, SRQ-TRH-016).
  if (first !== undefined && isProCommand(first)) {
    const logger = createLogger({ name: "tracehound", env, consolePrefix: false, file: false })
    const loaded = await loadTracehoundExtension(env, logger)
    if (loaded.status === "absent") {
      return refuse(logger, missingProExtensionRefusal(first, loaded.specifier))
    }
    if (loaded.status === "invalid") {
      return fail(logger, brokenProExtensionRefusal(first, loaded.specifier, loaded.reason))
    }
    const code = await loaded.extension.runCommand({
      command: first,
      args: argv.slice(1),
      env,
      logger,
      binName: "tracehound",
    })
    logger.close(code)
    finalizeTracehoundCliTelemetry(argv, code, env)
    return code
  }

  const parsed = parseCommandLine(argv)
  // Read-only queries, help, version, and refusals must never create, modify, or delete files
  // inside the scanned cmon-logging archive folder (SRQ-TRH-001).
  const writeFileLog = parsed.kind === "command" && MUTATING_COMMANDS.has(parsed.command)
  const logger = createLogger({ name: "tracehound", env, consolePrefix: false, file: writeFileLog })
  const loaded = await loadTracehoundExtension(env, logger)

  if (parsed.kind === "help") {
    const extraCommands = loaded.status === "loaded" ? loaded.extension.commands : undefined
    logger.cprint("INFO", parsed.command === null ? rootUsage(extraCommands) : commandUsage(parsed.command))
    logger.debug("the usage was printed.", {
      event: "tracehound.usage.printed",
      command: parsed.command ?? "",
    })
    logger.close(0)
    return 0
  }
  if (parsed.kind === "version") {
    logger.cprint("INFO", packageVersion())
    logger.close(0)
    return 0
  }
  if (parsed.kind === "refusal") return refuse(logger, parsed.message)

  const options = parsed.options
  if (parsed.command === "telemetry") {
    const code = runTracehoundTelemetryCommand(parsed.rawArgs ?? [], { env, logger })
    logger.close(code)
    return code
  }
  if (parsed.command === "feedback") {
    const code = await runTracehoundFeedbackCommand(parsed.rawArgs ?? [], { env, logger })
    logger.close(code)
    return code
  }
  if (SKILL_COMMANDS.has(parsed.command as SkillCommandName)) {
    const code = await runSkillCommand(parsed.command as SkillCommandName, options, env, logger)
    finalizeTracehoundCliTelemetry(argv, code, env)
    return code
  }
  if (parsed.command === "export-diagnostics" && !options.anonymized) {
    return refuse(logger, missingAnonymizedRefusal())
  }
  if (parsed.command === "connections") {
    const code = runConnectionsCommand({ options, env, logger, exitUsage: EXIT_USAGE, exitFailed: EXIT_FAILED })
    if (code === 0) finalizeTracehoundCliTelemetry(argv, code, env)
    return code
  }

  const root = resolve(options.dir ?? defaultArchiveRoot(env))
  if (options.dir !== undefined && !existsSync(root)) return refuse(logger, missingDirRefusal(root))
  if (parsed.command === "map-layer") {
    return runMapLayerCliCommand({ root, options, argv, env, logger, refuse, fail })
  }

  let since: Date | null = null
  if (options.since !== undefined) {
    const parsedSince = parseSince(options.since, new Date())
    if (parsedSince === undefined) return refuse(logger, badSinceRefusal(options.since))
    since = parsedSince
  }

  logger.info("the command line of tracehound was called.", {
    event: "tracehound.run.started",
    command: parsed.command,
    dir: root,
    args: argv.join(" "),
  })

  const scan = logger.outcomeLine("archive", ["dir", "files", "lines"])
  let outcome: StreamQueryOutcome
  try {
    outcome = executeStreamingQuery({
      command: parsed.command,
      root,
      id: parsed.id,
      since,
      program: options.program ?? null,
      limit: options.limit,
      category: options.category ?? null,
      hideOldBuilds: options.hideOldBuilds,
      env,
    })
  } catch (cause) {
    // The redactor is the second gate of the export: a gate that fails leaves no export behind,
    // so the command reports the failure instead of crashing with a stack trace.
    if (cause instanceof RedactorFailure) {
      scan.set({ dir: root })
      scan.end("refused")
      return fail(logger, redactorFailureRefusal(cause))
    }
    throw cause
  }
  scan.set({ dir: root, files: outcome.files, lines: outcome.lines })
  scan.end("scanned")

  // A folder that could not be read leaves its archives out of the answer: the answer would be
  // a lie, so the command fails instead of reporting a smaller machine than the real one.
  if (!outcome.ok) {
    return fail(logger, unreadableDirRefusal(outcome.unreadable))
  }

  const unknownId = refuseUnknownId(outcome.result, parsed.id ?? "", root, options)
  if (unknownId !== undefined) return fail(logger, unknownId)

  let lanes: readonly LaneResult[] | undefined
  if (options.siblings && (parsed.command === "session" || parsed.command === "trace")) {
    const compose = logger.outcomeLine("siblings", ["tools", "answered"])
    try {
      lanes = composeSiblingLanes({ command: parsed.command, id: parsed.id ?? "", env })
    } catch (cause) {
      compose.end("refused")
      return fail(logger, registryRefusal(cause))
    }
    compose.set({
      tools: lanes.length,
      answered: lanes.filter((lane) => lane.status === "ok").length,
    })
    compose.end("composed")
  }

  const withLanes = attachLanes(outcome.result, lanes)
  const uiLink = options.json ? buildTracehoundUiLink(withLanes, env) : undefined
  const result: QueryResult =
    uiLink && withLanes.command !== "export-diagnostics" ? { ...withLanes, uiLink } : withLanes
  logger.cprint("INFO", options.json ? renderJson(result) : renderText(result))
  logger.close(0)
  finalizeTracehoundCliTelemetry(argv, 0, env)
  return 0
}

function isDirectInvocation(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href
  } catch {
    return false
  }
}

if (isDirectInvocation()) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
      process.exitCode = EXIT_FAILED
    },
  )
}
