/**
 * Bounded-memory streaming query dispatcher and line-matching runners (`session`, `trace`,
 * `problems`) over pre-filtered cmon-logging archives.
 */
import { parseLogLine } from "@cmoniq/cmoniq-logging"
import {
  buildIdentityOfLine,
  createStreamBuffer,
  describeArchive,
  RUN_FINISHED_EVENT,
  streamArchiveFile,
  timeOf,
  UNKNOWN_BUILD_IDENTITY,
  walkArchiveFiles,
  type ArchiveIdentity,
  type ArchiveLine,
} from "./archives.js"
import type { LineRecord, LinesResult, QueryResult } from "./queries.js"
import { streamDiagnostics, streamRuns, streamSummary } from "./stream-aggregates.js"
import type { CommandName } from "./usage.js"

/** Minimum buffer size before trimming bounded top-N problem matches to `limit`. */
const MIN_PROBLEM_TRIM_BUFFER = 256

/** Raw-line pre-filter matching WARN/WARNING/ERROR/CRITICAL in either text or JSONL lines. */
const PROBLEM_RAW_PATTERN = /(warn|error|critical)/i

/** Input parameters for one streaming archive query. */
export interface StreamQueryInput {
  readonly command: CommandName
  readonly root: string
  readonly id?: string
  readonly since: Date | null
  readonly program: string | null
  readonly limit: number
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

function withinWindow(line: ArchiveLine, sinceMs: number | null): boolean {
  if (sinceMs === null) return true
  return line.time !== null && line.time >= sinceMs
}

function ofProgram(line: ArchiveLine, program: string | null): boolean {
  return program === null || line.program === program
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

function finalizeBuildIds(ids: ReadonlySet<string>): string[] {
  if (ids.size === 0) return [UNKNOWN_BUILD_IDENTITY]
  return [...ids].sort()
}

/** Parses a deferred `.run.finished` raw line only for files that had at least one query match. */
function buildIdFromRawEndLine(root: string, filePath: string, raw: string): string | null {
  const parsed = parseLogLine(raw)
  if (!parsed) return null
  const identity = describeArchive(root, filePath)
  return buildIdentityOfLine({
    archive: identity.archive,
    program: identity.program,
    kind: identity.kind,
    session: identity.session,
    timestamp: parsed.timestamp,
    time: timeOf(parsed.timestamp),
    level: parsed.level,
    event: parsed.event ?? null,
    message: parsed.message,
    trace: parsed.traceId ?? null,
    sessionKey: parsed.correlation?.cmon_session ?? null,
    fields: parsed.fields ?? null,
  })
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
        if (!withinWindow(line, sinceMs) || !ofProgram(line, program)) return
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
        fileBuildId = buildIdFromRawEndLine(root, file, pendingEndRaw)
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
      build_ids: finalizeBuildIds(buildIds),
    },
  }
}

function streamProblems(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
): { result: LinesResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const buildIds = new Set<string>()
  const readBuffer = createStreamBuffer()
  const trimThreshold = Math.max(limit * 4, MIN_PROBLEM_TRIM_BUFFER)
  const top: { line: ArchiveLine; seq: number }[] = []
  let total = 0
  let seq = 0
  let totalParsed = 0

  const compareProblems = (
    left: { line: ArchiveLine; seq: number },
    right: { line: ArchiveLine; seq: number },
  ): number => (right.line.time ?? 0) - (left.line.time ?? 0) || left.seq - right.seq

  for (const file of files) {
    let fileBuildId: string | null = null
    let pendingEndRaw: string | null = null
    let fileMatched = false
    const shouldParseRaw = (raw: string): boolean => {
      if (PROBLEM_RAW_PATTERN.test(raw)) return true
      if (pendingEndRaw === null && raw.includes(RUN_FINISHED_EVENT)) pendingEndRaw = raw
      return false
    }
    const stats = streamArchiveFile(
      root,
      file,
      (line) => {
        if (fileBuildId === null) fileBuildId = buildIdentityOfLine(line)
        if (!withinWindow(line, sinceMs) || !ofProgram(line, program)) return
        if (line.level !== "WARN" && line.level !== "ERROR") return
        total += 1
        fileMatched = true
        if (limit > 0) {
          top.push({ line, seq })
          seq += 1
          if (top.length >= trimThreshold) {
            top.sort(compareProblems)
            top.length = limit
          }
        }
      },
      shouldParseRaw,
      readBuffer,
    )
    totalParsed += stats.parsed
    if (fileMatched) {
      if (fileBuildId === null && pendingEndRaw !== null) {
        fileBuildId = buildIdFromRawEndLine(root, file, pendingEndRaw)
      }
      buildIds.add(fileBuildId ?? UNKNOWN_BUILD_IDENTITY)
    }
  }

  top.sort(compareProblems)
  const kept = top.slice(0, limit).map((entry) => toRecord(entry.line))
  return {
    lines: totalParsed,
    result: {
      command: "problems",
      dir: root,
      id: null,
      since: since?.toISOString() ?? null,
      program,
      count: kept.length,
      total,
      lines: kept,
      build_ids: finalizeBuildIds(buildIds),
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
      const ran = streamRuns(input.root, walk.files, input.since, input.program, input.limit)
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
      const ran = streamProblems(input.root, walk.files, input.since, input.program, input.limit)
      return { ok: true, files: walk.files.length, lines: ran.lines, result: ran.result }
    }
    case "summary": {
      const ran = streamSummary(input.root, walk.files, input.since, input.program, input.limit)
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
