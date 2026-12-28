/**
 * Streaming `problems` query over pre-filtered cmon-logging archives with problem-category
 * and build-freshness classification (`SRQ-TRH-017`).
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
  type ArchiveLine,
} from "./archives.js"
import {
  classifyBuildFreshness,
  classifyProblemCategory,
  createInstalledBuildResolver,
  emptyCategoryCounts,
  emptyFreshnessCounts,
  type BuildFreshness,
  type MutableCategoryCounts,
  type ProblemCategory,
} from "./classify.js"
import type { LineRecord, LinesResult } from "./query-types.js"

const MIN_PROBLEM_TRIM_BUFFER = 256
const PROBLEM_RAW_PATTERN = /(warn|error|critical)/i

interface PendingProblemEntry {
  readonly line: ArchiveLine
  readonly category: ProblemCategory
  readonly buildId: string
  readonly buildStatus: BuildFreshness | null
  readonly seq: number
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

/** Parses a deferred `.run.finished` raw line to recover its build identity and timestamp. */
export function buildMetaFromRawEndLine(
  root: string,
  filePath: string,
  raw: string,
): { readonly buildId: string | null; readonly time: number | null } {
  const parsed = parseLogLine(raw)
  if (!parsed) return { buildId: null, time: null }
  const identity = describeArchive(root, filePath)
  const parsedTime = timeOf(parsed.timestamp)
  const buildId = buildIdentityOfLine({
    archive: identity.archive,
    program: identity.program,
    kind: identity.kind,
    session: identity.session,
    timestamp: parsed.timestamp,
    time: parsedTime,
    level: parsed.level,
    event: parsed.event ?? null,
    message: parsed.message,
    trace: parsed.traceId ?? null,
    sessionKey: parsed.correlation?.cmon_session ?? null,
    fields: parsed.fields ?? null,
  })
  return { buildId, time: parsedTime }
}

/** Streams archive files to return classified `WARN` and `ERROR` lines ordered newest first. */
export function streamProblems(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
  categoryFilter: ProblemCategory | null = null,
  hideOldBuilds = false,
  env: NodeJS.ProcessEnv = process.env,
): { result: LinesResult; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const resolveInstalled = createInstalledBuildResolver(env)
  const latestArchiveBuild = new Map<string, { buildId: string; time: number }>()
  const buildIds = new Set<string>()
  const categories = emptyCategoryCounts()
  const freshness = emptyFreshnessCounts()
  const deferredByProgBuild = new Map<
    string,
    { readonly program: string; readonly buildId: string; readonly categories: MutableCategoryCounts }
  >()
  const readBuffer = createStreamBuffer()
  const trimThreshold = Math.max(limit * 4, MIN_PROBLEM_TRIM_BUFFER)
  const top: PendingProblemEntry[] = []
  let total = 0
  let seq = 0
  let totalParsed = 0

  const compareProblems = (left: PendingProblemEntry, right: PendingProblemEntry): number =>
    (right.line.time ?? 0) - (left.line.time ?? 0) || left.seq - right.seq

  for (const file of files) {
    const desc = describeArchive(root, file)
    let fileBuildId: string | null = null
    let fileEndTime: number | null = null
    let pendingEndRaw: string | null = null
    const fileProblems: { readonly line: ArchiveLine; readonly category: ProblemCategory }[] = []

    const shouldParseRaw = (raw: string): boolean => {
      if (PROBLEM_RAW_PATTERN.test(raw)) return true
      if (pendingEndRaw === null && raw.includes(RUN_FINISHED_EVENT)) pendingEndRaw = raw
      return false
    }
    const stats = streamArchiveFile(
      root,
      file,
      (line) => {
        if (fileBuildId === null) {
          const bid = buildIdentityOfLine(line)
          if (bid !== null) {
            fileBuildId = bid
            fileEndTime = line.time
          }
        }
        if (sinceMs !== null && (line.time === null || line.time < sinceMs)) return
        if (program !== null && line.program !== program) return
        if (line.level !== "WARN" && line.level !== "ERROR") return
        const category = classifyProblemCategory(line)
        if (!category) return
        if (categoryFilter !== null && category !== categoryFilter) return
        fileProblems.push({ line, category })
      },
      shouldParseRaw,
      readBuffer,
    )
    totalParsed += stats.parsed

    const installedForDesc = resolveInstalled(desc.program)
    if (fileBuildId === null && pendingEndRaw !== null && (fileProblems.length > 0 || installedForDesc === null)) {
      const meta = buildMetaFromRawEndLine(root, file, pendingEndRaw)
      fileBuildId = meta.buildId
      fileEndTime = meta.time
    }

    const resolvedBuildId = fileBuildId ?? UNKNOWN_BUILD_IDENTITY
    const progForLatest = fileProblems[0]?.line.program ?? desc.program
    if (resolvedBuildId !== UNKNOWN_BUILD_IDENTITY) {
      const t = fileEndTime ?? fileProblems[fileProblems.length - 1]?.line.time ?? 0
      const prev = latestArchiveBuild.get(progForLatest)
      if (!prev || t >= prev.time) {
        latestArchiveBuild.set(progForLatest, { buildId: resolvedBuildId, time: t })
      }
    }

    for (const item of fileProblems) {
      const installed = resolveInstalled(item.line.program)
      if (installed !== null) {
        const status = classifyBuildFreshness({
          buildId: resolvedBuildId,
          time: item.line.time,
          installed,
          latestArchiveBuildId: null,
        })
        if (hideOldBuilds && status === "superseded") continue
        total += 1
        categories[item.category] += 1
        freshness[status] += 1
        buildIds.add(resolvedBuildId)
        if (limit > 0) {
          top.push({ line: item.line, category: item.category, buildId: resolvedBuildId, buildStatus: status, seq })
          seq += 1
        }
      } else {
        const key = `${item.line.program}\0${resolvedBuildId}`
        let bucket = deferredByProgBuild.get(key)
        if (!bucket) {
          bucket = { program: item.line.program, buildId: resolvedBuildId, categories: emptyCategoryCounts() }
          deferredByProgBuild.set(key, bucket)
        }
        bucket.categories[item.category] += 1
        if (limit > 0) {
          top.push({ line: item.line, category: item.category, buildId: resolvedBuildId, buildStatus: null, seq })
          seq += 1
        }
      }
    }

    if (limit > 0 && top.length >= trimThreshold && (!hideOldBuilds || deferredByProgBuild.size === 0)) {
      top.sort(compareProblems)
      top.length = limit
    }
  }

  for (const bucket of deferredByProgBuild.values()) {
    const status = classifyBuildFreshness({
      buildId: bucket.buildId,
      time: null,
      installed: null,
      latestArchiveBuildId: latestArchiveBuild.get(bucket.program)?.buildId ?? null,
    })
    if (hideOldBuilds && status === "superseded") continue
    const count = bucket.categories.failure + bucket.categories.refusal + bucket.categories.chatter
    total += count
    categories.failure += bucket.categories.failure
    categories.refusal += bucket.categories.refusal
    categories.chatter += bucket.categories.chatter
    freshness[status] += count
    if (count > 0) buildIds.add(bucket.buildId)
  }

  const resolvedTop: { readonly entry: PendingProblemEntry; readonly buildStatus: BuildFreshness }[] = []
  for (const entry of top) {
    const buildStatus =
      entry.buildStatus ??
      classifyBuildFreshness({
        buildId: entry.buildId,
        time: entry.line.time,
        installed: null,
        latestArchiveBuildId: latestArchiveBuild.get(entry.line.program)?.buildId ?? null,
      })
    if (hideOldBuilds && buildStatus === "superseded") continue
    resolvedTop.push({ entry, buildStatus })
  }

  resolvedTop.sort((left, right) => compareProblems(left.entry, right.entry))
  const kept = resolvedTop.slice(0, limit).map(({ entry, buildStatus }) => ({
    ...toRecord(entry.line),
    category: entry.category,
    build_id: entry.buildId,
    build_status: buildStatus,
  }))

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
      build_ids: buildIds.size === 0 ? [UNKNOWN_BUILD_IDENTITY] : [...buildIds].sort(),
      categories,
      freshness,
    },
  }
}
