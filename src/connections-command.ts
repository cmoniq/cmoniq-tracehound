/**
 * CLI runner for `tracehound connections [--since <window>] [--json]` (SRQ-TRH-018).
 */
import type { Logger } from "@cmoniq/cmoniq-logging"
import { inspectConnections, renderConnections } from "./connections.js"
import type { TracehoundOptions } from "./options.js"
import { badSinceRefusal } from "./refusals.js"
import { parseSince } from "./time-window.js"

/** Execute the `connections` CLI command and return its process exit code. */
export function runConnectionsCommand(input: {
  readonly options: TracehoundOptions
  readonly env: NodeJS.ProcessEnv
  readonly logger: Logger
  readonly exitUsage: number
  readonly exitFailed: number
}): number {
  const { options, env, logger, exitUsage, exitFailed } = input
  let since: Date | null = null
  if (options.since !== undefined) {
    const parsedSince = parseSince(options.since, new Date())
    if (parsedSince === undefined) {
      logger.error(badSinceRefusal(options.since), { event: "tracehound.cli.refused" })
      logger.close(exitUsage)
      return exitUsage
    }
    since = parsedSince
  }
  try {
    const result = inspectConnections({ since, env })
    logger.cprint("INFO", options.json ? JSON.stringify(result, null, 2) : renderConnections(result))
    logger.close(0)
    return 0
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    logger.error(`REFUSED: the registry of the tools of the machine cannot be read.\n${message}`, {
      event: "tracehound.run.failed",
    })
    logger.close(exitFailed)
    return exitFailed
  }
}
