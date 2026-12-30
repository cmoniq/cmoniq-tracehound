/**
 * Deterministic problem-category and build-freshness classification for `tracehound` (`SRQ-TRH-017`).
 *
 * Strictly read-only, zero subprocesses, zero archive mutations:
 * - Problem category (`failure` | `refusal` | `chatter`) derives purely from the canonical
 *   `<program>.<subject>.<outcome>` event grammar and log level of each `WARN`/`ERROR` line.
 * - Build freshness (`current` | `superseded` | `unknown`) compares recorded `build_id` and
 *   epoch timestamps against the `build-identity.json` stamp adjacent to the program executable
 *   on `PATH`, falling back to the newest non-`unknown` `build_id` seen in the scanned archives.
 */
import { accessSync, constants, readFileSync, realpathSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { UNKNOWN_BUILD_IDENTITY } from "./archives.js"

/** Canonical problem categories for `WARN` and `ERROR` archive lines. */
export const PROBLEM_CATEGORIES = ["failure", "refusal", "chatter"] as const

/** One deterministic problem category. */
export type ProblemCategory = (typeof PROBLEM_CATEGORIES)[number]

/** Counts of `WARN` and `ERROR` lines partitioned by problem category. */
export interface CategoryCounts {
  readonly failure: number
  readonly refusal: number
  readonly chatter: number
}

/** Mutable accumulator matching `CategoryCounts`. */
export interface MutableCategoryCounts {
  failure: number
  refusal: number
  chatter: number
}

/** Canonical read-only build freshness states. */
export const BUILD_FRESHNESS_STATES = ["current", "superseded", "unknown"] as const

/** One read-only build freshness state. */
export type BuildFreshness = (typeof BUILD_FRESHNESS_STATES)[number]

/** Canonical category-driven triage statuses shared across `tracehound` and `tracehound-pro`. */
export const TRIAGE_STATUSES = [
  "ACTIVE_FAILURE",
  "REFUSAL_ONLY",
  "CHATTER_ONLY",
  "OLD_BUILD_ONLY",
  "HEALTHY",
] as const

/** One deterministic category-driven triage status. */
export type TriageStatus = (typeof TRIAGE_STATUSES)[number]

/** Counts of entries partitioned by build freshness. */
export interface FreshnessCounts {
  readonly current: number
  readonly superseded: number
  readonly unknown: number
}

/** Mutable accumulator matching `FreshnessCounts`. */
export interface MutableFreshnessCounts {
  current: number
  superseded: number
  unknown: number
}

/** Parsed installed build stamp discovered from an adjacent `build-identity.json`. */
export interface InstalledBuildInfo {
  readonly identity: string
  readonly identitySinceMs: number | null
}

const BUILD_IDENTITY_FILE = "build-identity.json"
const BUILD_IDENTITY_RE = /^[A-Za-z0-9._-]{1,64}$/
const EVENT_SHAPED_RE = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+){2,}$/
const SAFE_PROGRAM_RE = /^[A-Za-z0-9._-]+$/

/** Event outcomes on `WARN` lines that still represent real failures or service degradation. */
const FAILURE_WARN_OUTCOMES: ReadonlySet<string> = new Set([
  "failed",
  "error",
  "degraded",
  "broken",
  "crashed",
  "unreadable",
  "unreachable",
  "timeout",
  "missing",
  "absent",
  "fallback",
  "retry",
])

const REFUSAL_OUTCOMES: ReadonlySet<string> = new Set(["refused", "denied", "blocked"])

/** Type guard for canonical `ProblemCategory` values. */
export function isProblemCategory(value: string): value is ProblemCategory {
  return value === "failure" || value === "refusal" || value === "chatter"
}

/** Creates a zeroed mutable `CategoryCounts` accumulator. */
export function emptyCategoryCounts(): MutableCategoryCounts {
  return { failure: 0, refusal: 0, chatter: 0 }
}

/** Creates a zeroed mutable `FreshnessCounts` accumulator. */
export function emptyFreshnessCounts(): MutableFreshnessCounts {
  return { current: 0, superseded: 0, unknown: 0 }
}

function eventCandidateOf(event: string | null, message: string): string {
  if (event !== null) {
    const trimmed = event.trim().toLowerCase()
    if (trimmed.length > 0) return trimmed
  }
  const firstLine = (message.split(/\r?\n/, 1)[0] ?? "").trim().toLowerCase()
  return EVENT_SHAPED_RE.test(firstLine) ? firstLine : ""
}

function outcomeSegmentOf(eventName: string): string {
  const dot = eventName.lastIndexOf(".")
  return dot >= 0 ? eventName.slice(dot + 1) : ""
}

/**
 * Classifies one `WARN` or `ERROR` archive line into `failure`, `refusal`, or `chatter`.
 *
 * Returns `null` for non-problem levels (`INFO`, `DEBUG`, `SUCCESS`, etc.).
 */
export function classifyProblemCategory(input: {
  readonly level: string
  readonly event: string | null
  readonly message: string
}): ProblemCategory | null {
  if (input.level !== "WARN" && input.level !== "ERROR") return null

  const candidate = eventCandidateOf(input.event, input.message)
  const outcome = outcomeSegmentOf(candidate)

  if (REFUSAL_OUTCOMES.has(outcome) || outcome.endsWith("_refused")) {
    return "refusal"
  }
  if (candidate.endsWith(".run.finished")) {
    return "chatter"
  }
  if (input.level === "WARN") {
    return FAILURE_WARN_OUTCOMES.has(outcome) || outcome.endsWith("_failed") ? "failure" : "chatter"
  }
  return "failure"
}

function readStampFromFile(stampPath: string): InstalledBuildInfo | null {
  try {
    const parsed = JSON.parse(readFileSync(stampPath, "utf8")) as {
      identity?: unknown
      identitySince?: unknown
      builtAt?: unknown
    }
    const identity = parsed?.identity
    if (typeof identity !== "string" || !BUILD_IDENTITY_RE.test(identity)) return null
    const rawSince =
      typeof parsed.identitySince === "string"
        ? parsed.identitySince
        : typeof parsed.builtAt === "string"
          ? parsed.builtAt
          : null
    const parsedMs = rawSince !== null ? Date.parse(rawSince) : Number.NaN
    return {
      identity,
      identitySinceMs: Number.isFinite(parsedMs) ? parsedMs : null,
    }
  } catch {
    return null
  }
}

function findAdjacentStamp(scriptPath: string): InstalledBuildInfo | null {
  let dir = dirname(scriptPath)
  for (let depth = 0; depth < 3; depth += 1) {
    const stamp = readStampFromFile(join(dir, BUILD_IDENTITY_FILE))
    if (stamp !== null) return stamp
    if (basename(dir) === "dist") break
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * Resolves the currently installed build stamp (`identity` and `identitySinceMs`) for `program`
 * by following the executable on `PATH` and reading the adjacent `build-identity.json` file.
 *
 * Strictly read-only with zero subprocesses; returns `null` when unavailable or invalid.
 */
export function resolveInstalledBuild(
  program: string,
  env: NodeJS.ProcessEnv = process.env,
): InstalledBuildInfo | null {
  if (!program || program === "." || program === ".." || !SAFE_PROGRAM_RE.test(program)) {
    return null
  }
  const pathValue = env.PATH ?? ""
  for (const folder of pathValue.split(":")) {
    if (!folder) continue
    const candidate = join(folder, program)
    try {
      accessSync(candidate, constants.X_OK)
    } catch {
      continue
    }
    try {
      const resolved = realpathSync(candidate)
      return findAdjacentStamp(resolved)
    } catch {
      return null
    }
  }
  return null
}

/** Creates a per-scan memoized resolver so each program's stamp is read at most once. */
export function createInstalledBuildResolver(
  env: NodeJS.ProcessEnv = process.env,
): (program: string) => InstalledBuildInfo | null {
  const cache = new Map<string, InstalledBuildInfo | null>()
  return (program: string): InstalledBuildInfo | null => {
    if (cache.has(program)) return cache.get(program) ?? null
    const resolved = resolveInstalledBuild(program, env)
    cache.set(program, resolved)
    return resolved
  }
}

/**
 * Classifies one run or problem entry into `current`, `superseded`, or `unknown` build freshness.
 */
export function classifyBuildFreshness(input: {
  readonly buildId: string
  readonly time: number | null
  readonly installed: InstalledBuildInfo | null
  readonly latestArchiveBuildId?: string | null
}): BuildFreshness {
  const { buildId, time, installed, latestArchiveBuildId } = input
  if (installed !== null) {
    if (buildId !== UNKNOWN_BUILD_IDENTITY) {
      return buildId === installed.identity ? "current" : "superseded"
    }
    if (installed.identitySinceMs !== null && time !== null) {
      return time >= installed.identitySinceMs ? "current" : "superseded"
    }
    return "unknown"
  }
  if (latestArchiveBuildId && latestArchiveBuildId !== UNKNOWN_BUILD_IDENTITY) {
    if (buildId === UNKNOWN_BUILD_IDENTITY) return "unknown"
    return buildId === latestArchiveBuildId ? "current" : "superseded"
  }
  return "unknown"
}

/**
 * Aggregates build freshness across multiple occurrences in one issue cluster:
 * `current` if any occurrence is `current`, `superseded` if every occurrence is `superseded`,
 * and `unknown` otherwise.
 */
export function aggregateClusterFreshness(states: Iterable<BuildFreshness>): BuildFreshness {
  let sawAny = false
  let allSuperseded = true
  for (const state of states) {
    sawAny = true
    if (state === "current") return "current"
    if (state !== "superseded") allSuperseded = false
  }
  return sawAny && allSuperseded ? "superseded" : "unknown"
}

/** Derives the headline triage status from active (non-superseded) category counts and superseded problem count. */
export function classifyTriageStatus(input: {
  readonly activeFailures: number
  readonly activeRefusals: number
  readonly activeChatter: number
  readonly supersededProblems?: number
}): TriageStatus {
  if (input.activeFailures > 0) return "ACTIVE_FAILURE"
  if (input.activeRefusals > 0) return "REFUSAL_ONLY"
  if (input.activeChatter > 0) return "CHATTER_ONLY"
  if ((input.supersededProblems ?? 0) > 0) return "OLD_BUILD_ONLY"
  return "HEALTHY"
}

/** Derives the category-driven triage status of one run from its problem categories and build freshness. */
export function classifyRunTriageStatus(
  categories: CategoryCounts,
  buildStatus: BuildFreshness,
): TriageStatus {
  const total = categories.failure + categories.refusal + categories.chatter
  if (total === 0) return "HEALTHY"
  if (buildStatus === "superseded") return "OLD_BUILD_ONLY"
  return classifyTriageStatus({
    activeFailures: categories.failure,
    activeRefusals: categories.refusal,
    activeChatter: categories.chatter,
  })
}
