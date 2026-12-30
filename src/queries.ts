/**
 * The pure in-memory queries of tracehound: runs, session, trace, problems, and summary.
 */
import { buildIdentitiesByArchive, UNKNOWN_BUILD_IDENTITY, type ArchiveLine } from "./archives.js"
import {
  classifyBuildFreshness,
  classifyProblemCategory,
  classifyRunTriageStatus,
  classifyTriageStatus,
  createInstalledBuildResolver,
  emptyCategoryCounts,
  emptyFreshnessCounts,
  type BuildFreshness,
  type ProblemCategory,
} from "./classify.js"
import type {
  LineRecord,
  LinesResult,
  ProgramSummary,
  QueryContext,
  RunRecord,
  RunsResult,
  SummaryResult,
} from "./query-types.js"
import type { LaneResult } from "./siblings.js"

export type {
  LineRecord,
  LinesResult,
  ProgramSummary,
  QueryContext,
  QueryResult,
  RunRecord,
  RunsResult,
  SummaryResult,
} from "./query-types.js"

function withinWindow(line: ArchiveLine, since: Date | null): boolean {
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

function latestArchiveBuildsOf(
  lines: readonly ArchiveLine[],
  identities: ReadonlyMap<string, string>,
): Map<string, string> {
  const best = new Map<string, { buildId: string; time: number }>()
  for (const line of lines) {
    const buildId = identities.get(line.archive) ?? UNKNOWN_BUILD_IDENTITY
    if (buildId === UNKNOWN_BUILD_IDENTITY) continue
    const t = line.time ?? 0
    const prev = best.get(line.program)
    if (!prev || t >= prev.time) best.set(line.program, { buildId, time: t })
  }
  const result = new Map<string, string>()
  for (const [prog, entry] of best) result.set(prog, entry.buildId)
  return result
}

/** The runs of the archives, the newest first. */
export function runsResult(context: QueryContext): RunsResult {
  const identities = buildIdentitiesByArchive(context.lines)
  const latestBuilds = latestArchiveBuildsOf(context.lines, identities)
  const resolveInstalled = createInstalledBuildResolver(context.env)
  const hideOldBuilds = context.hideOldBuilds === true

  const byArchive = new Map<string, ArchiveLine[]>()
  for (const line of filteredLines(context)) {
    const group = byArchive.get(line.archive)
    if (group) group.push(line)
    else byArchive.set(line.archive, [line])
  }

  const runs: RunRecord[] = []
  for (const [archive, lines] of byArchive.entries()) {
    const traces: string[] = []
    const categories = emptyCategoryCounts()
    let maxTime: number | null = null
    for (const line of lines) {
      if (line.trace !== null && !traces.includes(line.trace)) traces.push(line.trace)
      if (line.time !== null && (maxTime === null || line.time > maxTime)) maxTime = line.time
      const cat = classifyProblemCategory(line)
      if (cat) categories[cat] += 1
    }
    const buildId = identities.get(archive) ?? UNKNOWN_BUILD_IDENTITY
    const program = lines[0].program
    const buildStatus = classifyBuildFreshness({
      buildId,
      time: maxTime ?? lines[0].time,
      installed: resolveInstalled(program),
      latestArchiveBuildId: latestBuilds.get(program) ?? null,
    })
    if (hideOldBuilds && buildStatus === "superseded") continue
    runs.push({
      archive,
      program,
      kind: lines[0].kind,
      session: lines[0].session,
      start: lines[0].timestamp,
      end: lines[lines.length - 1].timestamp,
      time: lines[0].time,
      lines: lines.length,
      levels: countLevels(lines),
      errors: lines.filter((line) => line.level === "ERROR").length,
      warnings: lines.filter((line) => line.level === "WARN").length,
      categories,
      outcome: outcomeOf(lines),
      triage_status: classifyRunTriageStatus(categories, buildStatus),
      traces,
      build_id: buildId,
      build_status: buildStatus,
    })
  }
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
  const latestBuilds = latestArchiveBuildsOf(context.lines, identities)
  const resolveInstalled = createInstalledBuildResolver(context.env)
  const categoryFilter = context.category ?? null
  const hideOldBuilds = context.hideOldBuilds === true

  const categories = emptyCategoryCounts()
  const freshness = emptyFreshnessCounts()
  const kept: {
    readonly line: ArchiveLine
    readonly category: ProblemCategory
    readonly buildId: string
    readonly buildStatus: BuildFreshness
  }[] = []

  const rawProblems = filteredLines(context)
    .filter((line) => line.level === "WARN" || line.level === "ERROR")
    .sort((left, right) => (right.time ?? 0) - (left.time ?? 0))

  for (const line of rawProblems) {
    const category = classifyProblemCategory(line)
    if (!category) continue
    const buildId = identities.get(line.archive) ?? UNKNOWN_BUILD_IDENTITY
    const buildStatus = classifyBuildFreshness({
      buildId,
      time: line.time,
      installed: resolveInstalled(line.program),
      latestArchiveBuildId: latestBuilds.get(line.program) ?? null,
    })
    if (categoryFilter !== null && category !== categoryFilter) continue
    if (hideOldBuilds && buildStatus === "superseded") continue
    categories[category] += 1
    freshness[buildStatus] += 1
    kept.push({ line, category, buildId, buildStatus })
  }

  return {
    command: "problems",
    dir: context.root,
    id: null,
    since: context.since?.toISOString() ?? null,
    program: context.program,
    count: Math.min(kept.length, context.limit),
    total: kept.length,
    lines: kept.slice(0, context.limit).map((entry) => ({
      ...toRecord(entry.line),
      category: entry.category,
      build_id: entry.buildId,
      build_status: entry.buildStatus,
    })),
    build_ids: buildIdsOf(
      kept.map((entry) => entry.line),
      identities,
    ),
    categories,
    freshness,
  }
}

/** The counts per program and level. */
export function summaryResult(context: QueryContext): SummaryResult {
  const identities = buildIdentitiesByArchive(context.lines)
  const latestBuilds = latestArchiveBuildsOf(context.lines, identities)
  const resolveInstalled = createInstalledBuildResolver(context.env)
  const hideOldBuilds = context.hideOldBuilds === true

  const allFiltered = filteredLines(context)
  const archiveMaxTime = new Map<string, number>()
  for (const line of allFiltered) {
    const t = line.time ?? 0
    const prev = archiveMaxTime.get(line.archive)
    if (prev === undefined || t > prev) archiveMaxTime.set(line.archive, t)
  }

  const lines = hideOldBuilds
    ? allFiltered.filter((line) => {
        const buildId = identities.get(line.archive) ?? UNKNOWN_BUILD_IDENTITY
        const status = classifyBuildFreshness({
          buildId,
          time: buildId === UNKNOWN_BUILD_IDENTITY ? line.time : (archiveMaxTime.get(line.archive) ?? line.time),
          installed: resolveInstalled(line.program),
          latestArchiveBuildId: latestBuilds.get(line.program) ?? null,
        })
        return status !== "superseded"
      })
    : allFiltered

  const byProgram = new Map<string, ArchiveLine[]>()
  for (const line of lines) {
    const group = byProgram.get(line.program)
    if (group) group.push(line)
    else byProgram.set(line.program, [line])
  }

  const totalCategories = emptyCategoryCounts()
  const totalFreshness = emptyFreshnessCounts()

  const programs: ProgramSummary[] = [...byProgram.entries()].map(([program, programLines]) => {
    const archives = new Set(programLines.map((line) => line.archive))
    const installed = resolveInstalled(program)
    const latestBuild = latestBuilds.get(program) ?? null
    const categories = emptyCategoryCounts()
    const activeCategories = emptyCategoryCounts()
    let supersededProblems = 0
    const freshness = emptyFreshnessCounts()
    for (const line of programLines) {
      const cat = classifyProblemCategory(line)
      if (!cat) continue
      const buildId = identities.get(line.archive) ?? UNKNOWN_BUILD_IDENTITY
      const status = classifyBuildFreshness({
        buildId,
        time: line.time,
        installed,
        latestArchiveBuildId: latestBuild,
      })
      categories[cat] += 1
      freshness[status] += 1
      if (status === "superseded") supersededProblems += 1
      else activeCategories[cat] += 1
      totalCategories[cat] += 1
      totalFreshness[status] += 1
    }
    return {
      program,
      runs: archives.size,
      lines: programLines.length,
      levels: countLevels(programLines),
      errors: programLines.filter((line) => line.level === "ERROR").length,
      warnings: programLines.filter((line) => line.level === "WARN").length,
      categories,
      freshness,
      current_build_id: installed?.identity ?? latestBuild,
      outcome: outcomeOf(programLines),
      triage_status: classifyTriageStatus({
        activeFailures: activeCategories.failure,
        activeRefusals: activeCategories.refusal,
        activeChatter: activeCategories.chatter,
        supersededProblems,
      }),
      start: programLines[0].timestamp,
      end: programLines[programLines.length - 1].timestamp,
    }
  })
  programs.sort((left, right) => right.lines - left.lines || left.program.localeCompare(right.program))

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
      categories: totalCategories,
      freshness: totalFreshness,
      levels: countLevels(lines),
    },
  }
}
