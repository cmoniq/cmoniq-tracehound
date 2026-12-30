/**
 * Streaming `runs` aggregation over pre-filtered cmon-logging archives with build freshness.
 */
import {
  buildIdentityOfLine,
  createStreamBuffer,
  describeArchive,
  streamArchiveFile,
  UNKNOWN_BUILD_IDENTITY,
  type ArchiveKind,
  type ArchiveLine,
} from "./archives.js"
import {
  classifyBuildFreshness,
  classifyProblemCategory,
  classifyRunTriageStatus,
  createInstalledBuildResolver,
  emptyCategoryCounts,
  type MutableCategoryCounts,
} from "./classify.js"
import type { RunRecord, RunsResult } from "./query-types.js"

function withinWindow(line: ArchiveLine, sinceMs: number | null): boolean {
  return sinceMs === null || (line.time !== null && line.time >= sinceMs)
}

function ofProgram(line: ArchiveLine, program: string | null): boolean {
  return program === null || line.program === program
}

function outcomeOfCounts(errors: number, warnings: number): "SUCCESS" | "WARN" | "ERROR" {
  if (errors > 0) return "ERROR"
  if (warnings > 0) return "WARN"
  return "SUCCESS"
}

interface RawRunSummary {
  readonly archive: string
  readonly program: string
  readonly kind: ArchiveKind
  readonly session: string | null
  readonly start: string
  readonly end: string
  readonly time: number | null
  readonly maxTime: number | null
  readonly lines: number
  readonly levels: Record<string, number>
  readonly errors: number
  readonly warnings: number
  readonly categories: MutableCategoryCounts
  readonly traces: readonly string[]
  readonly buildId: string
}

/** Streams archive files one by one to build `RunRecord` summaries without retaining lines. */
export function streamRuns(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
  hideOldBuilds = false,
  env: NodeJS.ProcessEnv = process.env,
): { result: RunsResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const resolveInstalled = createInstalledBuildResolver(env)
  const latestArchiveBuild = new Map<string, { buildId: string; time: number }>()
  const rawRuns: RawRunSummary[] = []
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of files) {
    const desc = describeArchive(root, file)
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
    let lastTime: number | null = null
    let allMaxTime = 0
    const levels: Record<string, number> = {}
    let errors = 0
    let warnings = 0
    const categories = emptyCategoryCounts()
    const traces: string[] = []
    const traceSet = new Set<string>()
    let buildId: string | null = null

    const stats = streamArchiveFile(root, file, (line) => {
      if (buildId === null) buildId = buildIdentityOfLine(line)
      if (line.time !== null && line.time >= allMaxTime) allMaxTime = line.time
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
        lastTime = line.time
      } else {
        if (order < minOrder) {
          minOrder = order
          start = line.timestamp
          firstTime = line.time
        }
        if (order >= maxOrder) {
          maxOrder = order
          end = line.timestamp
          lastTime = line.time
        }
      }

      count += 1
      levels[line.level] = (levels[line.level] ?? 0) + 1
      if (line.level === "ERROR") errors += 1
      if (line.level === "WARN") warnings += 1
      const cat = classifyProblemCategory(line)
      if (cat) categories[cat] += 1
      if (line.trace !== null && !traceSet.has(line.trace)) {
        traceSet.add(line.trace)
        traces.push(line.trace)
      }
    }, undefined, readBuffer)
    totalParsed += stats.parsed

    const resolvedBuildId = buildId ?? UNKNOWN_BUILD_IDENTITY
    const progKey = runProgram || desc.program
    if (resolvedBuildId !== UNKNOWN_BUILD_IDENTITY) {
      const prev = latestArchiveBuild.get(progKey)
      if (!prev || allMaxTime >= prev.time) {
        latestArchiveBuild.set(progKey, { buildId: resolvedBuildId, time: allMaxTime })
      }
    }

    if (count > 0) {
      rawRuns.push({
        archive,
        program: runProgram,
        kind,
        session,
        start,
        end,
        time: firstTime,
        maxTime: lastTime ?? firstTime,
        lines: count,
        levels,
        errors,
        warnings,
        categories,
        traces,
        buildId: resolvedBuildId,
      })
    }
  }

  const runs: RunRecord[] = []
  for (const run of rawRuns) {
    const buildStatus = classifyBuildFreshness({
      buildId: run.buildId,
      time: run.maxTime,
      installed: resolveInstalled(run.program),
      latestArchiveBuildId: latestArchiveBuild.get(run.program)?.buildId ?? null,
    })
    if (hideOldBuilds && buildStatus === "superseded") continue
    runs.push({
      archive: run.archive,
      program: run.program,
      kind: run.kind,
      session: run.session,
      start: run.start,
      end: run.end,
      time: run.time,
      lines: run.lines,
      levels: run.levels,
      errors: run.errors,
      warnings: run.warnings,
      categories: run.categories,
      outcome: outcomeOfCounts(run.errors, run.warnings),
      triage_status: classifyRunTriageStatus(run.categories, buildStatus),
      traces: run.traces,
      build_id: run.buildId,
      build_status: buildStatus,
    })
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
