/**
 * Streaming aggregation queries (`runs`, `summary`, `export-diagnostics`) over pre-filtered
 * cmon-logging archives without retaining individual `ArchiveLine` objects in memory.
 */
import {
  buildIdentityOfLine,
  createStreamBuffer,
  streamArchiveFile,
  UNKNOWN_BUILD_IDENTITY,
  type ArchiveKind,
  type ArchiveLine,
} from "./archives.js"
import { createExportAccumulator, redactExport, type DiagnosticsExport } from "./diagnostics.js"
import type { ProgramSummary, RunRecord, RunsResult, SummaryResult } from "./queries.js"

function withinWindow(line: ArchiveLine, sinceMs: number | null): boolean {
  if (sinceMs === null) return true
  return line.time !== null && line.time >= sinceMs
}

function ofProgram(line: ArchiveLine, program: string | null): boolean {
  return program === null || line.program === program
}

function outcomeOfCounts(errors: number, warnings: number): "SUCCESS" | "WARN" | "ERROR" {
  if (errors > 0) return "ERROR"
  if (warnings > 0) return "WARN"
  return "SUCCESS"
}

/** Streams archive files one by one to build `RunRecord` summaries without retaining lines. */
export function streamRuns(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
): { result: RunsResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const runs: RunRecord[] = []
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of files) {
    let archive = ""
    let runProgram = ""
    let kind: ArchiveKind = "run"
    let session: string | null = null
    let count = 0
    let minOrder = 0
    let maxOrder = 0
    let start = ""
    let end = ""
    let firstTime: number | null = null
    const levels: Record<string, number> = {}
    let errors = 0
    let warnings = 0
    const traces: string[] = []
    const traceSet = new Set<string>()
    let buildId: string | null = null

    const stats = streamArchiveFile(root, file, (line) => {
      if (buildId === null) buildId = buildIdentityOfLine(line)
      if (!withinWindow(line, sinceMs) || !ofProgram(line, program)) return

      const order = line.time ?? 0
      if (count === 0) {
        archive = line.archive
        runProgram = line.program
        kind = line.kind
        session = line.session
        minOrder = order
        maxOrder = order
        start = line.timestamp
        end = line.timestamp
        firstTime = line.time
      } else {
        if (order < minOrder) {
          minOrder = order
          start = line.timestamp
          firstTime = line.time
        }
        if (order >= maxOrder) {
          maxOrder = order
          end = line.timestamp
        }
      }

      count += 1
      levels[line.level] = (levels[line.level] ?? 0) + 1
      if (line.level === "ERROR") errors += 1
      if (line.level === "WARN") warnings += 1
      if (line.trace !== null && !traceSet.has(line.trace)) {
        traceSet.add(line.trace)
        traces.push(line.trace)
      }
    }, undefined, readBuffer)
    totalParsed += stats.parsed

    if (count > 0) {
      runs.push({
        archive,
        program: runProgram,
        kind,
        session,
        start,
        end,
        time: firstTime,
        lines: count,
        levels,
        errors,
        warnings,
        outcome: outcomeOfCounts(errors, warnings),
        traces,
        build_id: buildId ?? UNKNOWN_BUILD_IDENTITY,
      })
    }
  }

  runs.sort((left, right) => (right.time ?? 0) - (left.time ?? 0))
  return {
    lines: totalParsed,
    result: {
      command: "runs",
      dir: root,
      since: since?.toISOString() ?? null,
      program,
      count: Math.min(runs.length, limit),
      total: runs.length,
      runs: runs.slice(0, limit),
    },
  }
}

interface ProgramAccumulator {
  runs: number
  lines: number
  levels: Record<string, number>
  errors: number
  warnings: number
  minOrder: number
  maxOrder: number
  start: string
  end: string
}

/** Streams archive files to build per-program counts without retaining lines in memory. */
export function streamSummary(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
): { result: SummaryResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const byProgram = new Map<string, ProgramAccumulator>()
  const totalLevels: Record<string, number> = {}
  const readBuffer = createStreamBuffer()
  let totalRuns = 0
  let totalLines = 0
  let totalErrors = 0
  let totalWarnings = 0
  let totalParsed = 0

  for (const file of files) {
    const programsInFile = new Set<string>()
    const stats = streamArchiveFile(root, file, (line) => {
      if (!withinWindow(line, sinceMs) || !ofProgram(line, program)) return
      const order = line.time ?? 0
      let acc = byProgram.get(line.program)
      if (!acc) {
        acc = {
          runs: 0,
          lines: 0,
          levels: {},
          errors: 0,
          warnings: 0,
          minOrder: order,
          maxOrder: order,
          start: line.timestamp,
          end: line.timestamp,
        }
        byProgram.set(line.program, acc)
      } else {
        if (order < acc.minOrder) {
          acc.minOrder = order
          acc.start = line.timestamp
        }
        if (order >= acc.maxOrder) {
          acc.maxOrder = order
          acc.end = line.timestamp
        }
      }
      if (!programsInFile.has(line.program)) {
        programsInFile.add(line.program)
        acc.runs += 1
      }
      acc.lines += 1
      acc.levels[line.level] = (acc.levels[line.level] ?? 0) + 1
      totalLines += 1
      totalLevels[line.level] = (totalLevels[line.level] ?? 0) + 1
      if (line.level === "ERROR") {
        acc.errors += 1
        totalErrors += 1
      }
      if (line.level === "WARN") {
        acc.warnings += 1
        totalWarnings += 1
      }
    }, undefined, readBuffer)
    totalParsed += stats.parsed
    if (programsInFile.size > 0) totalRuns += 1
  }

  const programs: ProgramSummary[] = [...byProgram.entries()]
    .map(([name, acc]) => ({
      program: name,
      runs: acc.runs,
      lines: acc.lines,
      levels: acc.levels,
      errors: acc.errors,
      warnings: acc.warnings,
      outcome: outcomeOfCounts(acc.errors, acc.warnings),
      start: acc.start,
      end: acc.end,
    }))
    .sort((left, right) => right.lines - left.lines)

  return {
    lines: totalParsed,
    result: {
      command: "summary",
      dir: root,
      since: since?.toISOString() ?? null,
      program,
      count: Math.min(programs.length, limit),
      total: programs.length,
      programs: programs.slice(0, limit),
      totals: {
        runs: totalRuns,
        lines: totalLines,
        errors: totalErrors,
        warnings: totalWarnings,
        levels: totalLevels,
      },
    },
  }
}

/** Streams archive files directly into the allowlist-only diagnostics accumulator. */
export function streamDiagnostics(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
): { result: DiagnosticsExport; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const accumulator = createExportAccumulator()
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of files) {
    const stats = streamArchiveFile(
      root,
      file,
      (line) => {
        if (!withinWindow(line, sinceMs) || !ofProgram(line, program)) return
        accumulator.add(line)
      },
      undefined,
      readBuffer,
    )
    totalParsed += stats.parsed
  }
  return { lines: totalParsed, result: redactExport(accumulator.finish(limit)) }
}
