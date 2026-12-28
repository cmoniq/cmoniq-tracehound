/**
 * Bounded-memory streaming query dispatcher and entity-matching runners (`session`, `trace`)
 * over pre-filtered cmon-logging archives.
 */
import {
  buildIdentityOfLine,
  createStreamBuffer,
  RUN_FINISHED_EVENT,
  streamArchiveFile,
  UNKNOWN_BUILD_IDENTITY,
  walkArchiveFiles,
  type ArchiveIdentity,
  type ArchiveLine,
} from "./archives.js"
import type { ProblemCategory } from "./classify.js"
import type { LineRecord, LinesResult, QueryResult } from "./query-types.js"
import { streamDiagnostics, streamRuns, streamSummary } from "./stream-aggregates.js"
import { buildMetaFromRawEndLine, streamProblems } from "./stream-problems.js"
import type { CommandName } from "./usage.js"

/** Input parameters for one streaming archive query. */
export interface StreamQueryInput {
  readonly command: CommandName
  readonly root: string
  readonly id?: string
  readonly since: Date | null
  readonly program: string | null
  readonly limit: number
  readonly category?: ProblemCategory | null
  readonly hideOldBuilds?: boolean
  readonly env?: NodeJS.ProcessEnv
}

/** Outcome of scanning and querying the pre-filtered archive files. */
export type StreamQueryOutcome =
  | {
      readonly ok: false
      readonly files: number
      readonly lines: number
      readonly unreadable: readonly string[]
    }
  | {
      readonly ok: true
      readonly files: number
      readonly lines: number
      readonly result: QueryResult
    }

function toRecord(line: ArchiveLine): LineRecord {
  return {
    timestamp: line.timestamp,
    level: line.level,
    program: line.program,
    archive: line.archive,
    event: line.event,
    message: line.message,
    trace: line.trace,
    session: line.sessionKey,
    fields: line.fields,
  }
}

function streamFilteredEntity(
  command: "session" | "trace",
  root: string,
  files: readonly string[],
  id: string,
  since: Date | null,
  program: string | null,
  limit: number,
): { result: LinesResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const escapedId = JSON.stringify(id).slice(1, -1)
  const matched: ArchiveLine[] = []
  const buildIds = new Set<string>()
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of files) {
    let fileBuildId: string | null = null
    let pendingEndRaw: string | null = null
    let fileMatched = false
    const shouldParseRaw = (raw: string, identity: ArchiveIdentity): boolean => {
      if (command === "session" && identity.session !== null && identity.session.includes(id)) {
        return true
      }
      if (raw.includes(id) || raw.includes(escapedId)) return true
      if (pendingEndRaw === null && raw.includes(RUN_FINISHED_EVENT)) pendingEndRaw = raw
      return false
    }
    const stats = streamArchiveFile(
      root,
      file,
      (line) => {
        if (fileBuildId === null) fileBuildId = buildIdentityOfLine(line)
        if (sinceMs !== null && (line.time === null || line.time < sinceMs)) return
        if (program !== null && line.program !== program) return
        const isMatch =
          command === "trace"
            ? line.trace === id
            : (line.sessionKey !== null &&
                (line.sessionKey === id || line.sessionKey.endsWith(`:${id}`))) ||
              (line.session !== null && line.session.includes(id))
        if (!isMatch) return
        fileMatched = true
        matched.push(line)
      },
      shouldParseRaw,
      readBuffer,
    )
    totalParsed += stats.parsed
    if (fileMatched) {
      if (fileBuildId === null && pendingEndRaw !== null) {
        fileBuildId = buildMetaFromRawEndLine(root, file, pendingEndRaw).buildId
      }
      buildIds.add(fileBuildId ?? UNKNOWN_BUILD_IDENTITY)
    }
  }

  matched.sort((left, right) => (left.time ?? 0) - (right.time ?? 0))
  return {
    lines: totalParsed,
    result: {
      command,
      dir: root,
      id,
      since: since?.toISOString() ?? null,
      program,
      count: Math.min(matched.length, limit),
      total: matched.length,
      lines: matched.slice(0, limit).map(toRecord),
      build_ids: buildIds.size === 0 ? [UNKNOWN_BUILD_IDENTITY] : [...buildIds].sort(),
    },
  }
}

/** Runs any archive query by pre-filtering paths and streaming files with bounded memory. */
export function executeStreamingQuery(input: StreamQueryInput): StreamQueryOutcome {
  const walk = walkArchiveFiles(input.root, { program: input.program, since: input.since })
  if (walk.unreadable.length > 0) {
    return { ok: false, files: walk.files.length, lines: 0, unreadable: walk.unreadable }
  }

  switch (input.command) {
    case "runs": {
      const ran = streamRuns(
        input.root,
        walk.files,
        input.since,
        input.program,
        input.limit,
        input.hideOldBuilds === true,
        input.env,
      )
      return { ok: true, files: walk.files.length, lines: ran.lines, result: ran.result }
    }
    case "session":
    case "trace": {
      const ran = streamFilteredEntity(
        input.command,
        input.root,
        walk.files,
        input.id ?? "",
        input.since,
        input.program,
        input.limit,
      )
      return { ok: true, files: walk.files.length, lines: ran.lines, result: ran.result }
    }
    case "problems": {
      const ran = streamProblems(
        input.root,
        walk.files,
        input.since,
        input.program,
        input.limit,
        input.category ?? null,
        input.hideOldBuilds === true,
        input.env,
      )
      return { ok: true, files: walk.files.length, lines: ran.lines, result: ran.result }
    }
    case "summary": {
      const ran = streamSummary(
        input.root,
        walk.files,
        input.since,
        input.program,
        input.limit,
        input.hideOldBuilds === true,
        input.env,
      )
      return { ok: true, files: walk.files.length, lines: ran.lines, result: ran.result }
    }
    case "export-diagnostics": {
      const ran = streamDiagnostics(input.root, walk.files, input.since, input.program, input.limit)
      return { ok: true, files: walk.files.length, lines: ran.lines, result: ran.result }
    }
    default:
      throw new Error(`the command ${input.command} does not read the archives of the machine.`)
  }
}
