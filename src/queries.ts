/**
 * The queries of tracehound: the runs, the lines of a session, the lines of a trace, the
 * problems and the summary of a folder of archives.
 *
 * Every query is a pure function of the lines that were read and of the options of the command
 * line, so the same archives always give the same answer.
 */
import {
  buildIdentitiesByArchive,
  UNKNOWN_BUILD_IDENTITY,
  type ArchiveKind,
  type ArchiveLine,
} from "./archives.js"
import type { DiagnosticsExport } from "./diagnostics.js"
import type { LaneResult } from "./siblings.js"

/** What every query needs: the lines that were read and the filters of the command line. */
export interface QueryContext {
  readonly root: string
  readonly lines: readonly ArchiveLine[]
  readonly since: Date | null
  readonly program: string | null
  readonly limit: number
}

/** One line of the result. */
export interface LineRecord {
  readonly timestamp: string
  readonly level: string
  readonly program: string
  readonly archive: string
  readonly event: string | null
  readonly message: string
  readonly trace: string | null
  readonly session: string | null
  readonly fields: unknown
}

/** One run of the result. */
export interface RunRecord {
  readonly archive: string
  readonly program: string
  readonly kind: ArchiveKind
  readonly session: string | null
  readonly start: string
  readonly end: string
  /** The moment of the run in milliseconds since the epoch; null when no line of it carried a readable moment. */
  readonly time: number | null
  readonly lines: number
  readonly levels: Readonly<Record<string, number>>
  readonly errors: number
  readonly warnings: number
  readonly outcome: "SUCCESS" | "WARN" | "ERROR"
  readonly traces: readonly string[]
  /**
   * The identity of the build that the run recorded in the end line of its archive.
   *
   * The identity is the one the archive recorded; a run that recorded none - an archive of a
   * build that is older than the identity, or the archive of a session, which has no end line -
   * is `unknown`, and the identity is never guessed from the checkout of the machine.
   */
  readonly build_id: string
}

/** One program of the summary. */
export interface ProgramSummary {
  readonly program: string
  readonly runs: number
  readonly lines: number
  readonly levels: Readonly<Record<string, number>>
  readonly errors: number
  readonly warnings: number
  readonly outcome: "SUCCESS" | "WARN" | "ERROR"
  readonly start: string
  readonly end: string
}

/** The result of the runs. */
export interface RunsResult {
  readonly command: "runs"
  readonly dir: string
  readonly since: string | null
  readonly program: string | null
  readonly count: number
  readonly total: number
  readonly runs: readonly RunRecord[]
}

/** The result of the lines of a session, of a trace and of the problems. */
export interface LinesResult {
  readonly command: "session" | "trace" | "problems"
  readonly dir: string
  readonly id: string | null
  readonly since: string | null
  readonly program: string | null
  readonly count: number
  readonly total: number
  readonly lines: readonly LineRecord[]
  /**
   * The identities of the builds that the archives of the kept lines recorded.
   *
   * Every archive that wrote a kept line contributes the identity it recorded, and an archive
   * that recorded none contributes `unknown`. The list holds every distinct identity, sorted, so
   * that two runs of two builds stay apart; a result without a line names no build, and the list
   * is `unknown`.
   */
  readonly build_ids: readonly string[]
  /** The lanes of the sibling tools; absent when the command line did not ask for them. */
  readonly lanes?: readonly LaneResult[]
}

/** The result of the summary. */
export interface SummaryResult {
  readonly command: "summary"
  readonly dir: string
  readonly since: string | null
  readonly program: string | null
  readonly count: number
  readonly total: number
  readonly programs: readonly ProgramSummary[]
  readonly totals: {
    readonly runs: number
    readonly lines: number
    readonly errors: number
    readonly warnings: number
    readonly levels: Readonly<Record<string, number>>
  }
}

/** The result of every command. */
export type QueryResult = RunsResult | LinesResult | SummaryResult | DiagnosticsExport

function withinWindow(line: ArchiveLine, since: Date | null): boolean {
  // A line without a readable moment cannot be placed in a window, so it stays out of it.
  if (since === null) return true
  return line.time !== null && line.time >= since.getTime()
}

function ofProgram(line: ArchiveLine, program: string | null): boolean {
  return program === null || line.program === program
}

/** The lines that pass the filters of the command line. */
export function filteredLines(context: QueryContext): ArchiveLine[] {
  return context.lines.filter(
    (line) => withinWindow(line, context.since) && ofProgram(line, context.program),
  )
}

/** The identities of the builds that the archives of the kept lines recorded. */
function buildIdsOf(lines: readonly ArchiveLine[], identities: Map<string, string>): string[] {
  const ids = new Set<string>()
  for (const line of lines) ids.add(identities.get(line.archive) ?? UNKNOWN_BUILD_IDENTITY)
  if (ids.size === 0) return [UNKNOWN_BUILD_IDENTITY]
  return [...ids].sort()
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

function countLevels(lines: readonly ArchiveLine[]): Record<string, number> {
  const levels: Record<string, number> = {}
  for (const line of lines) levels[line.level] = (levels[line.level] ?? 0) + 1
  return levels
}

function outcomeOf(lines: readonly ArchiveLine[]): "SUCCESS" | "WARN" | "ERROR" {
  if (lines.some((line) => line.level === "ERROR")) return "ERROR"
  if (lines.some((line) => line.level === "WARN")) return "WARN"
  return "SUCCESS"
}

/** The runs of the archives, the newest first. */
export function runsResult(context: QueryContext): RunsResult {
  const identities = buildIdentitiesByArchive(context.lines)
  const byArchive = new Map<string, ArchiveLine[]>()
  for (const line of filteredLines(context)) {
    const group = byArchive.get(line.archive)
    if (group) group.push(line)
    else byArchive.set(line.archive, [line])
  }

  const runs: RunRecord[] = [...byArchive.entries()].map(([archive, lines]) => {
    const traces: string[] = []
    for (const line of lines) {
      if (line.trace !== null && !traces.includes(line.trace)) traces.push(line.trace)
    }
    return {
      archive,
      program: lines[0].program,
      kind: lines[0].kind,
      session: lines[0].session,
      start: lines[0].timestamp,
      end: lines[lines.length - 1].timestamp,
      time: lines[0].time,
      lines: lines.length,
      levels: countLevels(lines),
      errors: lines.filter((line) => line.level === "ERROR").length,
      warnings: lines.filter((line) => line.level === "WARN").length,
      outcome: outcomeOf(lines),
      traces,
      build_id: identities.get(archive) ?? UNKNOWN_BUILD_IDENTITY,
    }
  })
  // The newest first, by the moment of the run and not by the text of its timestamp: the text
  // archive and the JSONL archive write the moment in two different forms, and their texts do
  // not compare as moments do.
  runs.sort((left, right) => (right.time ?? 0) - (left.time ?? 0))

  return {
    command: "runs",
    dir: context.root,
    since: context.since?.toISOString() ?? null,
    program: context.program,
    count: Math.min(runs.length, context.limit),
    total: runs.length,
    runs: runs.slice(0, context.limit),
  }
}

/** The lines of one session: the lines that name the session, and the lines of its archive. */
export function sessionResult(
  context: QueryContext,
  id: string,
  lanes?: readonly LaneResult[],
): LinesResult {
  const identities = buildIdentitiesByArchive(context.lines)
  const lines = filteredLines(context).filter(
    (line) =>
      (line.sessionKey !== null &&
        (line.sessionKey === id || line.sessionKey.endsWith(`:${id}`))) ||
      (line.session !== null && line.session.includes(id)),
  )
  return {
    command: "session",
    dir: context.root,
    id,
    since: context.since?.toISOString() ?? null,
    program: context.program,
    count: Math.min(lines.length, context.limit),
    total: lines.length,
    lines: lines.slice(0, context.limit).map(toRecord),
    build_ids: buildIdsOf(lines, identities),
    ...(lanes === undefined ? {} : { lanes }),
  }
}

/** The lines of one trace. */
export function traceResult(
  context: QueryContext,
  id: string,
  lanes?: readonly LaneResult[],
): LinesResult {
  const identities = buildIdentitiesByArchive(context.lines)
  const lines = filteredLines(context).filter((line) => line.trace === id)
  return {
    command: "trace",
    dir: context.root,
    id,
    since: context.since?.toISOString() ?? null,
    program: context.program,
    count: Math.min(lines.length, context.limit),
    total: lines.length,
    lines: lines.slice(0, context.limit).map(toRecord),
    build_ids: buildIdsOf(lines, identities),
    ...(lanes === undefined ? {} : { lanes }),
  }
}

/** The lines that warned or failed, the newest first. */
export function problemsResult(context: QueryContext): LinesResult {
  const identities = buildIdentitiesByArchive(context.lines)
  const lines = filteredLines(context)
    .filter((line) => line.level === "WARN" || line.level === "ERROR")
    .sort((left, right) => (right.time ?? 0) - (left.time ?? 0))
  return {
    command: "problems",
    dir: context.root,
    id: null,
    since: context.since?.toISOString() ?? null,
    program: context.program,
    count: Math.min(lines.length, context.limit),
    total: lines.length,
    lines: lines.slice(0, context.limit).map(toRecord),
    build_ids: buildIdsOf(lines, identities),
  }
}

/** The counts per program and level. */
export function summaryResult(context: QueryContext): SummaryResult {
  const lines = filteredLines(context)
  const byProgram = new Map<string, ArchiveLine[]>()
  for (const line of lines) {
    const group = byProgram.get(line.program)
    if (group) group.push(line)
    else byProgram.set(line.program, [line])
  }

  const programs: ProgramSummary[] = [...byProgram.entries()].map(([program, programLines]) => {
    const archives = new Set(programLines.map((line) => line.archive))
    return {
      program,
      runs: archives.size,
      lines: programLines.length,
      levels: countLevels(programLines),
      errors: programLines.filter((line) => line.level === "ERROR").length,
      warnings: programLines.filter((line) => line.level === "WARN").length,
      outcome: outcomeOf(programLines),
      start: programLines[0].timestamp,
      end: programLines[programLines.length - 1].timestamp,
    }
  })
  programs.sort((left, right) => right.lines - left.lines)

  return {
    command: "summary",
    dir: context.root,
    since: context.since?.toISOString() ?? null,
    program: context.program,
    count: Math.min(programs.length, context.limit),
    total: programs.length,
    programs: programs.slice(0, context.limit),
    totals: {
      runs: new Set(lines.map((line) => line.archive)).size,
      lines: lines.length,
      errors: lines.filter((line) => line.level === "ERROR").length,
      warnings: lines.filter((line) => line.level === "WARN").length,
      levels: countLevels(lines),
    },
  }
}
