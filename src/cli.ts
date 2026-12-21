#!/usr/bin/env node
/**
 * The command line of tracehound.
 *
 * The result of a command goes to stdout (as JSON with `--json`), the diagnostics and the
 * refusals go to stderr, and the run itself is logged through cmon-logging.
 */
import { existsSync, realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { xdgStateHome } from "@cmoniq/cmoniq-config"
import { createLogger, type Logger } from "@cmoniq/cmoniq-logging"
import { scanArchives } from "./archives.js"
import { anonymizedExport } from "./diagnostics.js"
import { parseCommandLine, type TracehoundOptions } from "./options.js"
import {
  filteredLines,
  problemsResult,
  runsResult,
  sessionResult,
  summaryResult,
  traceResult,
  type QueryContext,
  type QueryResult,
} from "./queries.js"
import {
  badSinceRefusal,
  missingAnonymizedRefusal,
  missingDirRefusal,
  unreadableDirRefusal,
  unknownIdeRefusal,
} from "./refusals.js"
import { renderJson, renderText } from "./report.js"
import {
  checkTracehoundSkills,
  installTracehoundSkills,
  removeTracehoundSkills,
  renderSkillCheck,
  renderSkillInstall,
  renderSkillRemove,
  type SkillCommandInput,
} from "./skills.js"
import { AGENTIC_IDES } from "@cmoniq/cmoniq-ide-adapter"
import { composeSiblingLanes, type LaneResult } from "./siblings.js"
import { parseSince } from "./time-window.js"
import { commandUsage, rootUsage, type CommandName } from "./usage.js"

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

function queryResult(
  command: CommandName,
  context: QueryContext,
  id: string | undefined,
  lanes: readonly LaneResult[] | undefined,
): QueryResult {
  switch (command) {
    case "runs":
      return runsResult(context)
    case "session":
      return sessionResult(context, id ?? "", lanes)
    case "trace":
      return traceResult(context, id ?? "", lanes)
    case "problems":
      return problemsResult(context)
    case "summary":
      return summaryResult(context)
    case "export-diagnostics":
      return anonymizedExport(filteredLines(context), context.limit)
    default:
      throw new Error(`the command ${command} does not read the archives of the machine.`)
  }
}

/**
 * Runs one command that works on the skill of tracehound.
 *
 * The skill is compiled from the deck of the tool and written into the skill folders of the IDEs
 * by the rizzler: the command line names the IDE and reads the report of the rizzler.
 */
function runSkillCommand(
  command: "install-skill" | "check-skill" | "remove-skill",
  options: TracehoundOptions,
  env: NodeJS.ProcessEnv,
  logger: Logger,
): number {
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
    event: "tracehound.skills.started",
    command,
    ide: ide ?? "",
  })

  try {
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
export async function runCli(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const logger = createLogger({ name: "tracehound", env, consolePrefix: false })
  const parsed = parseCommandLine(argv)

  if (parsed.kind === "help") {
    logger.cprint("INFO", parsed.command === null ? rootUsage() : commandUsage(parsed.command))
    logger.debug("the usage was printed.", {
      event: "tracehound.usage.printed",
      command: parsed.command ?? "",
    })
    logger.close(0)
    return 0
  }
  if (parsed.kind === "refusal") return refuse(logger, parsed.message)

  const options = parsed.options
  // The commands that work on the skill read no archive: they write into the skill folders.
  if (parsed.command === "install-skill" || parsed.command === "check-skill" || parsed.command === "remove-skill") {
    return runSkillCommand(parsed.command, options, env, logger)
  }
  // The export exists only in its anonymized form: there is no other export to ask for.
  if (parsed.command === "export-diagnostics" && !options.anonymized) {
    return refuse(logger, missingAnonymizedRefusal())
  }

  const root = resolve(options.dir ?? defaultArchiveRoot(env))
  if (options.dir !== undefined && !existsSync(root)) {
    return refuse(logger, missingDirRefusal(root))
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
  const scanned = scanArchives(root)
  scan.set({ dir: root, files: scanned.files, lines: scanned.lines.length })
  scan.end("scanned")

  // A folder that could not be read leaves its archives out of the answer: the answer would be
  // a lie, so the command fails instead of reporting a smaller machine than the real one.
  if (scanned.unreadable.length > 0) {
    return fail(logger, unreadableDirRefusal(scanned.unreadable))
  }

  const context: QueryContext = {
    root,
    lines: scanned.lines,
    since,
    program: options.program ?? null,
    limit: options.limit,
  }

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

  const result = queryResult(parsed.command, context, parsed.id, lanes)
  logger.cprint("INFO", options.json ? renderJson(result) : renderText(result))
  logger.close(0)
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
  process.exitCode = await runCli(process.argv.slice(2))
}
