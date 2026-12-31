/**
 * CLI execution handler for `tracehound map-layer` (`SRQ-TRH-017`).
 */
import type { Logger } from "@cmoniq/cmoniq-logging"
import {
  ALL_ACTIVITY_WINDOW,
  DEFAULT_ACTIVITY_WINDOW,
  renderActivityMapLayerText,
  resolveRegisteredTracehoundUiUrl,
  scanActivityMapLayer,
} from "./activity-map-layer.js"
import type { TracehoundOptions } from "./options.js"
import {
  badSinceRefusal,
  RedactorFailure,
  redactorFailureRefusal,
  unreadableDirRefusal,
} from "./refusals.js"
import { parseSince } from "./time-window.js"

export interface RunMapLayerCliInput {
  readonly root: string
  readonly options: TracehoundOptions
  readonly argv: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly logger: Logger
  readonly refuse: (logger: Logger, message: string) => number
  readonly fail: (logger: Logger, message: string) => number
}

/** Execute `tracehound map-layer`, resolving the default `24h` / `all` window and emitting stdout. */
export function runMapLayerCliCommand(input: RunMapLayerCliInput): number {
  const { root, options, argv, env, logger, refuse, fail } = input
  const now = new Date()
  let since: Date | null = null
  let windowLabel = DEFAULT_ACTIVITY_WINDOW

  if (options.since === undefined) {
    since = parseSince(DEFAULT_ACTIVITY_WINDOW, now) ?? null
  } else if (options.since.trim().toLowerCase() === ALL_ACTIVITY_WINDOW) {
    since = null
    windowLabel = ALL_ACTIVITY_WINDOW
  } else {
    const parsedSince = parseSince(options.since, now)
    if (parsedSince === undefined) return refuse(logger, badSinceRefusal(options.since))
    since = parsedSince
    windowLabel = options.since.trim()
  }

  logger.info("the command line of tracehound was called.", {
    event: "tracehound.run.started",
    command: "map-layer",
    dir: root,
    args: argv.join(" "),
  })

  const scan = logger.outcomeLine("archive", ["dir", "files", "lines"])
  let outcome
  try {
    outcome = scanActivityMapLayer(root, {
      since,
      windowLabel,
      program: options.program ?? null,
      env,
      tracehoundUiUrl: resolveRegisteredTracehoundUiUrl(env),
    })
  } catch (cause) {
    if (cause instanceof RedactorFailure) {
      scan.set({ dir: root })
      scan.end("refused")
      return fail(logger, redactorFailureRefusal(cause))
    }
    throw cause
  }

  scan.set({ dir: root, files: outcome.files, lines: outcome.lines })
  scan.end("scanned")
  if (!outcome.ok) {
    return fail(logger, unreadableDirRefusal(outcome.unreadable))
  }

  logger.cprint(
    "INFO",
    options.json ? JSON.stringify(outcome.layer, null, 2) : renderActivityMapLayerText(outcome.layer),
  )
  logger.close(0)
  return 0
}
