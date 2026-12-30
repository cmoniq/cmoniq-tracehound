/**
 * Streaming `summary` aggregation over pre-filtered cmon-logging archives with problem categories
 * and build freshness.
 */
import {
  buildIdentityOfLine,
  createStreamBuffer,
  describeArchive,
  streamArchiveFile,
  UNKNOWN_BUILD_IDENTITY,
  type ArchiveLine,
} from "./archives.js"
import {
  classifyBuildFreshness,
  classifyProblemCategory,
  classifyTriageStatus,
  createInstalledBuildResolver,
  emptyCategoryCounts,
  emptyFreshnessCounts,
  type MutableCategoryCounts,
  type MutableFreshnessCounts,
  type ProblemCategory,
} from "./classify.js"
import type { ProgramSummary, SummaryResult } from "./query-types.js"

interface SliceStats {
  lines: number
  levels: Record<string, number>
  errors: number
  warnings: number
  categories: MutableCategoryCounts
  minOrder: number
  maxOrder: number
  start: string
  end: string
}

interface ProblemRecord {
  readonly time: number | null
  readonly category: ProblemCategory
}

interface FileSummaryBucket {
  readonly program: string
  readonly buildId: string
  readonly maxTime: number | null
  readonly all: SliceStats
  readonly problems: readonly ProblemRecord[]
  readonly currentOnly?: SliceStats
}

interface ProgramAccumulator {
  runs: number
  lines: number
  levels: Record<string, number>
  errors: number
  warnings: number
  categories: MutableCategoryCounts
  activeCategories: MutableCategoryCounts
  supersededProblems: number
  freshness: MutableFreshnessCounts
  minOrder: number
  maxOrder: number
  start: string
  end: string
}

function emptySlice(): SliceStats {
  return {
    lines: 0,
    levels: {},
    errors: 0,
    warnings: 0,
    categories: emptyCategoryCounts(),
    minOrder: Number.POSITIVE_INFINITY,
    maxOrder: -1,
    start: "",
    end: "",
  }
}

function recordLineInto(slice: SliceStats, line: ArchiveLine, cat: "failure" | "refusal" | "chatter" | null): void {
  const order = line.time ?? 0
  if (slice.lines === 0 || order < slice.minOrder) {
    slice.minOrder = order
    slice.start = line.timestamp
  }
  if (slice.lines === 0 || order >= slice.maxOrder) {
    slice.maxOrder = order
    slice.end = line.timestamp
  }
  slice.lines += 1
  slice.levels[line.level] = (slice.levels[line.level] ?? 0) + 1
  if (line.level === "ERROR") slice.errors += 1
  if (line.level === "WARN") slice.warnings += 1
  if (cat) slice.categories[cat] += 1
}

function outcomeOfCounts(errors: number, warnings: number): "SUCCESS" | "WARN" | "ERROR" {
  if (errors > 0) return "ERROR"
  if (warnings > 0) return "WARN"
  return "SUCCESS"
}

/** Streams archive files to build per-program counts without retaining lines in memory. */
export function streamSummary(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
  hideOldBuilds = false,
  env: NodeJS.ProcessEnv = process.env,
): { result: SummaryResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const resolveInstalled = createInstalledBuildResolver(env)
  const latestArchiveBuild = new Map<string, { buildId: string; time: number }>()
  const fileBuckets: FileSummaryBucket[] = []
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of files) {
    const desc = describeArchive(root, file)
    let fileBuildId: string | null = null
    let allMaxTime = 0
    const perProg = new Map<
      string,
      { all: SliceStats; cur: SliceStats; problems: ProblemRecord[]; maxTime: number | null }
    >()

    const stats = streamArchiveFile(root, file, (line) => {
      if (fileBuildId === null) fileBuildId = buildIdentityOfLine(line)
      if (line.time !== null && line.time >= allMaxTime) allMaxTime = line.time
      if (sinceMs !== null && (line.time === null || line.time < sinceMs)) return
      if (program !== null && line.program !== program) return

      let acc = perProg.get(line.program)
      if (!acc) {
        acc = { all: emptySlice(), cur: emptySlice(), problems: [], maxTime: line.time }
        perProg.set(line.program, acc)
      } else if (line.time !== null && (acc.maxTime === null || line.time > acc.maxTime)) {
        acc.maxTime = line.time
      }

      const cat = classifyProblemCategory(line)
      recordLineInto(acc.all, line, cat)
      if (cat) acc.problems.push({ time: line.time, category: cat })

      const sinceStamp = resolveInstalled(line.program)?.identitySinceMs ?? null
      if (sinceStamp === null || line.time === null || line.time >= sinceStamp) {
        recordLineInto(acc.cur, line, cat)
      }
    }, undefined, readBuffer)
    totalParsed += stats.parsed

    const resolvedBuildId = fileBuildId ?? UNKNOWN_BUILD_IDENTITY
    const fallbackProg = perProg.size === 1 ? [...perProg.keys()][0] : desc.program
    if (resolvedBuildId !== UNKNOWN_BUILD_IDENTITY) {
      const prev = latestArchiveBuild.get(fallbackProg)
      if (!prev || allMaxTime >= prev.time) {
        latestArchiveBuild.set(fallbackProg, { buildId: resolvedBuildId, time: allMaxTime })
      }
    }

    for (const [progName, acc] of perProg.entries()) {
      if (resolvedBuildId !== UNKNOWN_BUILD_IDENTITY && progName !== fallbackProg) {
        const prev = latestArchiveBuild.get(progName)
        if (!prev || allMaxTime >= prev.time) {
          latestArchiveBuild.set(progName, { buildId: resolvedBuildId, time: allMaxTime })
        }
      }
      fileBuckets.push({
        program: progName,
        buildId: resolvedBuildId,
        maxTime: acc.maxTime,
        all: acc.all,
        problems: acc.problems,
        ...(resolvedBuildId === UNKNOWN_BUILD_IDENTITY ? { currentOnly: acc.cur } : {}),
      })
    }
  }

  const byProgram = new Map<string, ProgramAccumulator>()
  const totalLevels: Record<string, number> = {}
  const totalCategories = emptyCategoryCounts()
  const totalFreshness = emptyFreshnessCounts()
  let totalRuns = 0
  let totalLines = 0
  let totalErrors = 0
  let totalWarnings = 0

  for (const bucket of fileBuckets) {
    const installed = resolveInstalled(bucket.program)
    const latestBuild = latestArchiveBuild.get(bucket.program)?.buildId ?? null
    let slice = bucket.all
    const bucketFreshness = emptyFreshnessCounts()
    const bucketActive = emptyCategoryCounts()
    let bucketSuperseded = 0

    if (bucket.buildId !== UNKNOWN_BUILD_IDENTITY) {
      const status = classifyBuildFreshness({
        buildId: bucket.buildId,
        time: bucket.maxTime,
        installed,
        latestArchiveBuildId: latestBuild,
      })
      if (hideOldBuilds && status === "superseded") continue
      bucketFreshness[status] += slice.errors + slice.warnings
      if (status === "superseded") {
        bucketSuperseded += slice.categories.failure + slice.categories.refusal + slice.categories.chatter
      } else {
        bucketActive.failure += slice.categories.failure
        bucketActive.refusal += slice.categories.refusal
        bucketActive.chatter += slice.categories.chatter
      }
    } else if (hideOldBuilds && installed?.identitySinceMs !== null && installed?.identitySinceMs !== undefined) {
      if (!bucket.currentOnly || bucket.currentOnly.lines === 0) continue
      slice = bucket.currentOnly
      for (const prob of bucket.problems) {
        const status = classifyBuildFreshness({
          buildId: UNKNOWN_BUILD_IDENTITY,
          time: prob.time,
          installed,
          latestArchiveBuildId: latestBuild,
        })
        if (status !== "superseded") {
          bucketFreshness[status] += 1
          bucketActive[prob.category] += 1
        }
      }
    } else {
      for (const prob of bucket.problems) {
        const status = classifyBuildFreshness({
          buildId: UNKNOWN_BUILD_IDENTITY,
          time: prob.time,
          installed,
          latestArchiveBuildId: latestBuild,
        })
        bucketFreshness[status] += 1
        if (status === "superseded") bucketSuperseded += 1
        else bucketActive[prob.category] += 1
      }
    }

    let acc = byProgram.get(bucket.program)
    if (!acc) {
      acc = {
        runs: 0,
        lines: 0,
        levels: {},
        errors: 0,
        warnings: 0,
        categories: emptyCategoryCounts(),
        activeCategories: emptyCategoryCounts(),
        supersededProblems: 0,
        freshness: emptyFreshnessCounts(),
        minOrder: slice.minOrder,
        maxOrder: slice.maxOrder,
        start: slice.start,
        end: slice.end,
      }
      byProgram.set(bucket.program, acc)
    } else {
      if (slice.minOrder < acc.minOrder) {
        acc.minOrder = slice.minOrder
        acc.start = slice.start
      }
      if (slice.maxOrder >= acc.maxOrder) {
        acc.maxOrder = slice.maxOrder
        acc.end = slice.end
      }
    }

    acc.runs += 1
    acc.lines += slice.lines
    acc.errors += slice.errors
    acc.warnings += slice.warnings
    acc.categories.failure += slice.categories.failure
    acc.categories.refusal += slice.categories.refusal
    acc.categories.chatter += slice.categories.chatter
    acc.activeCategories.failure += bucketActive.failure
    acc.activeCategories.refusal += bucketActive.refusal
    acc.activeCategories.chatter += bucketActive.chatter
    acc.supersededProblems += bucketSuperseded
    acc.freshness.current += bucketFreshness.current
    acc.freshness.superseded += bucketFreshness.superseded
    acc.freshness.unknown += bucketFreshness.unknown
    for (const [lvl, cnt] of Object.entries(slice.levels)) {
      acc.levels[lvl] = (acc.levels[lvl] ?? 0) + cnt
      totalLevels[lvl] = (totalLevels[lvl] ?? 0) + cnt
    }

    totalRuns += 1
    totalLines += slice.lines
    totalErrors += slice.errors
    totalWarnings += slice.warnings
    totalCategories.failure += slice.categories.failure
    totalCategories.refusal += slice.categories.refusal
    totalCategories.chatter += slice.categories.chatter
    totalFreshness.current += bucketFreshness.current
    totalFreshness.superseded += bucketFreshness.superseded
    totalFreshness.unknown += bucketFreshness.unknown
  }

  const programs: ProgramSummary[] = [...byProgram.entries()]
    .map(([name, acc]) => ({
      program: name,
      runs: acc.runs,
      lines: acc.lines,
      levels: acc.levels,
      errors: acc.errors,
      warnings: acc.warnings,
      categories: acc.categories,
      freshness: acc.freshness,
      current_build_id: resolveInstalled(name)?.identity ?? latestArchiveBuild.get(name)?.buildId ?? null,
      outcome: outcomeOfCounts(acc.errors, acc.warnings),
      triage_status: classifyTriageStatus({
        activeFailures: acc.activeCategories.failure,
        activeRefusals: acc.activeCategories.refusal,
        activeChatter: acc.activeCategories.chatter,
        supersededProblems: acc.supersededProblems,
      }),
      start: acc.start,
      end: acc.end,
    }))
    .sort((left, right) => right.lines - left.lines || left.program.localeCompare(right.program))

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
        categories: totalCategories,
        freshness: totalFreshness,
        levels: totalLevels,
      },
    },
  }
}
