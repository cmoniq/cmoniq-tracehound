/**
 * `@cmoniq/cmoniq-map` `Activity` layer builder for `tracehound` (Step 9 of `shared-map`).
 *
 * Streams `cmon-logging` archives read-only and emits an allowlist-only, redactor-verified
 * `LayerSnapshot` reporting per-part runs and errors (separating current-build errors from
 * superseded older-build errors) with zero prompts, zero filesystem paths, and zero session IDs.
 */
import type { ConnectionData } from "@cmoniq/cmoniq-config"
import {
  DEFAULT_LAYER_TIMEOUT_MS,
  PUBLIC_PART_IDS,
  type ConnectionLayerEntry,
  type LayerEntry,
  type LayerSnapshot,
} from "@cmoniq/cmoniq-map"
import { redactObject } from "@cmoniq/cmoniq-redactor"
import {
  activityPartLayerState,
  ALL_ACTIVITY_WINDOW,
  buildActivityLayerEntries,
  formatWindowPhrase,
  projectConnectionActivity,
  renderActivityMapLayerText,
  resolveRegisteredTracehoundUiUrl,
  type PartActivityCounts,
} from "./activity-map-format.js"
import {
  buildIdentityOfLine,
  createStreamBuffer,
  describeArchive,
  streamArchiveFile,
  UNKNOWN_BUILD_IDENTITY,
  walkArchiveFiles,
} from "./archives.js"
import { classifyBuildFreshness, createInstalledBuildResolver } from "./classify.js"
import { inspectConnections } from "./connections.js"
import { RedactorFailure } from "./refusals.js"

export {
  activityPartLayerState,
  ALL_ACTIVITY_WINDOW,
  renderActivityMapLayerText,
  resolveRegisteredTracehoundUiUrl,
  type PartActivityCounts,
}

/** Canonical layer ID, display name, and loopback HTTP path for `tracehound`'s Activity layer. */
export const ACTIVITY_LAYER_ID = "tracehound"
export const ACTIVITY_LAYER_NAME = "Activity"
export const ACTIVITY_LAYER_ENDPOINT = "/api/map/layers/activity"

/** Default sliding window used when `tracehound map-layer` is invoked without `--since`. */
export const DEFAULT_ACTIVITY_WINDOW = "24h"

const PRO_SUFFIX = "-pro"
const PUBLIC_PART_ID_SET = new Set<string>(PUBLIC_PART_IDS)

/** Known Pro packages, shared libraries, and tool aliases collapsed onto canonical map parts. */
const PROGRAM_TO_MAP_PART: Readonly<Record<string, string>> = Object.freeze({
  "quotapus-pro": "quotapus",
  "tracehound-pro": "tracehound",
  "tracehound-ui": "tracehound",
  "cmoniq-config": "registry",
  "cmon-logging": "logs",
  redactor: "logs",
  "alignment-cockpit": "reqcoon",
  agentic_ide_adapter_interface: "ide-adapter",
})

/** Options controlling `buildActivityMapLayer` and `scanActivityMapLayer`. */
export interface BuildActivityMapLayerOptions {
  readonly since?: Date | null
  /** Explicit window token shown in entry text (e.g. `"24h"`, `"1h"`, `"all"`); derived from `since` if omitted. */
  readonly windowLabel?: string
  readonly program?: string | null
  readonly env?: NodeJS.ProcessEnv
  /**
   * Optional loopback UI URL of `tracehound-pro` (e.g. `"http://127.0.0.1:4178"`), or `""` for
   * same-origin relative `#view=inbox&program=<part>` links. Omit to emit entries without `link`.
   */
  readonly tracehoundUiUrl?: string
  /** Explicit ISO-8601 timestamp for `checkedAt`; defaults to current time. */
  readonly checkedAt?: string
  /** Optional override for the `cmon-logging` recorded connections directory (defaults to `$XDG_STATE_HOME/cmoniq/connections`). */
  readonly connectionsDir?: string
  /** Optional injectable machine connection data for deterministic edge-liveness classification. */
  readonly connectionData?: ConnectionData
  /** When `false`, skips reading connection liveness metadata (default `true`). */
  readonly includeConnections?: boolean
}

/** Outcome of scanning an archive directory to produce the Activity layer. */
export type ActivityLayerScanOutcome =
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
      readonly parts: readonly PartActivityCounts[]
      readonly layer: LayerSnapshot
    }

interface FileActivityBucket {
  readonly program: string
  readonly buildId: string
  readonly maxTime: number | null
  readonly errorTimes: readonly (number | null)[]
  readonly warnings: number
}

interface MutablePartCounts {
  runs: number
  errors: number
  currentErrors: number
  oldBuildErrors: number
  unknownBuildErrors: number
  warnings: number
}

/** Collapse Pro packages and known library/tool aliases onto their canonical map part ID. */
export function normalizeProgramToMapPart(rawProgram: string): string {
  const trimmed = rawProgram.trim()
  const lower = trimmed.toLowerCase()
  const mapped = PROGRAM_TO_MAP_PART[lower]
  if (mapped !== undefined) return mapped
  if (lower.endsWith(PRO_SUFFIX)) {
    const base = lower.slice(0, -PRO_SUFFIX.length)
    if (PUBLIC_PART_ID_SET.has(base)) return base
  }
  return trimmed
}

function redactLayerSnapshot(snapshot: LayerSnapshot): LayerSnapshot {
  try {
    // Redact header, entries, and connections individually so nested `details[]` stay well below
    // `@cmoniq/cmoniq-redactor`'s `MAX_REDACT_DEPTH` (4) while scrubbing every string field.
    const { entries, connections, ...header } = snapshot
    const redactedHeader = redactObject(header) as Omit<LayerSnapshot, "entries" | "connections">
    const redactedEntries = entries.map((entry) => redactObject(entry) as LayerEntry)
    const redactedConnections = connections?.map((conn) => redactObject(conn) as ConnectionLayerEntry)
    return {
      ...redactedHeader,
      entries: redactedEntries,
      ...(redactedConnections !== undefined ? { connections: redactedConnections } : {}),
    }
  } catch (cause) {
    throw new RedactorFailure(cause)
  }
}

/**
 * Build an allowlist-only, redactor-verified `@cmoniq/cmoniq-map` `LayerSnapshot` from
 * aggregated per-part activity counts and optional edge-liveness marks.
 */
export function buildActivityMapLayer(
  parts: readonly PartActivityCounts[],
  options: Pick<BuildActivityMapLayerOptions, "since" | "windowLabel" | "tracehoundUiUrl" | "checkedAt"> & {
    readonly connections?: readonly ConnectionLayerEntry[]
    readonly unmappedByPart?: ReadonlyMap<string, number>
  } = {},
): LayerSnapshot {
  const windowPhrase = formatWindowPhrase(options.windowLabel, options.since)
  const entries = buildActivityLayerEntries(parts, {
    windowPhrase,
    ...(options.tracehoundUiUrl !== undefined ? { tracehoundUiUrl: options.tracehoundUiUrl } : {}),
    ...(options.unmappedByPart !== undefined ? { unmappedByPart: options.unmappedByPart } : {}),
  })

  return redactLayerSnapshot({
    id: ACTIVITY_LAYER_ID,
    name: ACTIVITY_LAYER_NAME,
    status: "ready",
    checkedAt: options.checkedAt ?? new Date().toISOString(),
    timeoutMs: DEFAULT_LAYER_TIMEOUT_MS,
    entries,
    ...(options.connections && options.connections.length > 0 ? { connections: options.connections } : {}),
  })
}

/** Build an honest `unavailable` Activity layer snapshot with cleared entries and no raw paths. */
export function buildUnavailableActivityLayer(reason: string): LayerSnapshot {
  return {
    id: ACTIVITY_LAYER_ID,
    name: ACTIVITY_LAYER_NAME,
    status: "unavailable",
    reason,
    timeoutMs: DEFAULT_LAYER_TIMEOUT_MS,
    entries: [],
  }
}

/**
 * Stream `cmon-logging` archives read-only and build the `Activity` map layer snapshot.
 *
 * Reads only program identifiers, log levels, timestamps, and `.run.finished` `build_id` values
 * for freshness classification; never retains or emits prompts, messages, paths, or session IDs.
 */
export function scanActivityMapLayer(
  root: string,
  options: BuildActivityMapLayerOptions = {},
): ActivityLayerScanOutcome {
  const since = options.since ?? null
  const program = options.program ?? null
  const env = options.env ?? process.env

  const walk = walkArchiveFiles(root, { program, since })
  if (walk.unreadable.length > 0) {
    return { ok: false, files: walk.files.length, lines: 0, unreadable: walk.unreadable }
  }

  const sinceMs = since?.getTime() ?? null
  const resolveInstalled = createInstalledBuildResolver(env)
  const latestArchiveBuild = new Map<string, { buildId: string; time: number }>()
  const fileBuckets: FileActivityBucket[] = []
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of walk.files) {
    const desc = describeArchive(root, file)
    let fileBuildId: string | null = null
    let allMaxTime = 0
    const perProgram = new Map<
      string,
      { maxTime: number | null; errorTimes: (number | null)[]; warnings: number }
    >()

    const stats = streamArchiveFile(
      root,
      file,
      (line) => {
        if (fileBuildId === null) fileBuildId = buildIdentityOfLine(line)
        if (line.time !== null && line.time >= allMaxTime) allMaxTime = line.time
        if (sinceMs !== null && (line.time === null || line.time < sinceMs)) return
        if (program !== null && line.program !== program) return

        let acc = perProgram.get(line.program)
        if (!acc) {
          acc = { maxTime: line.time, errorTimes: [], warnings: 0 }
          perProgram.set(line.program, acc)
        } else if (line.time !== null && (acc.maxTime === null || line.time > acc.maxTime)) {
          acc.maxTime = line.time
        }
        if (line.level === "ERROR") acc.errorTimes.push(line.time)
        else if (line.level === "WARN") acc.warnings += 1
      },
      undefined,
      readBuffer,
    )
    totalParsed += stats.parsed

    const resolvedBuildId = fileBuildId ?? UNKNOWN_BUILD_IDENTITY
    const fallbackProg = perProgram.size === 1 ? [...perProgram.keys()][0]! : desc.program
    if (resolvedBuildId !== UNKNOWN_BUILD_IDENTITY) {
      const prev = latestArchiveBuild.get(fallbackProg)
      if (!prev || allMaxTime >= prev.time) {
        latestArchiveBuild.set(fallbackProg, { buildId: resolvedBuildId, time: allMaxTime })
      }
    }

    for (const [progName, acc] of perProgram.entries()) {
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
        errorTimes: acc.errorTimes,
        warnings: acc.warnings,
      })
    }
  }

  const byPart = new Map<string, MutablePartCounts>()
  for (const bucket of fileBuckets) {
    const installed = resolveInstalled(bucket.program)
    const latestBuild = latestArchiveBuild.get(bucket.program)?.buildId ?? null
    let currentErrors = 0
    let oldBuildErrors = 0
    let unknownBuildErrors = 0

    if (bucket.errorTimes.length > 0) {
      if (bucket.buildId !== UNKNOWN_BUILD_IDENTITY) {
        const freshness = classifyBuildFreshness({
          buildId: bucket.buildId,
          time: bucket.maxTime,
          installed,
          latestArchiveBuildId: latestBuild,
        })
        if (freshness === "current") currentErrors += bucket.errorTimes.length
        else if (freshness === "superseded") oldBuildErrors += bucket.errorTimes.length
        else unknownBuildErrors += bucket.errorTimes.length
      } else {
        for (const errorTime of bucket.errorTimes) {
          const freshness = classifyBuildFreshness({
            buildId: UNKNOWN_BUILD_IDENTITY,
            time: errorTime,
            installed,
            latestArchiveBuildId: latestBuild,
          })
          if (freshness === "current") currentErrors += 1
          else if (freshness === "superseded") oldBuildErrors += 1
          else unknownBuildErrors += 1
        }
      }
    }

    const part = normalizeProgramToMapPart(bucket.program)
    let partAcc = byPart.get(part)
    if (!partAcc) {
      partAcc = {
        runs: 0,
        errors: 0,
        currentErrors: 0,
        oldBuildErrors: 0,
        unknownBuildErrors: 0,
        warnings: 0,
      }
      byPart.set(part, partAcc)
    }
    partAcc.runs += 1
    partAcc.errors += bucket.errorTimes.length
    partAcc.currentErrors += currentErrors
    partAcc.oldBuildErrors += oldBuildErrors
    partAcc.unknownBuildErrors += unknownBuildErrors
    partAcc.warnings += bucket.warnings
  }

  const parts: PartActivityCounts[] = [...byPart.entries()]
    .map(([part, acc]) => ({
      part,
      runs: acc.runs,
      errors: acc.errors,
      currentErrors: acc.currentErrors,
      oldBuildErrors: acc.oldBuildErrors,
      unknownBuildErrors: acc.unknownBuildErrors,
      warnings: acc.warnings,
    }))
    .sort((left, right) => left.part.localeCompare(right.part))

  let connections: readonly ConnectionLayerEntry[] | undefined
  let unmappedByPart: ReadonlyMap<string, number> | undefined
  if (options.includeConnections !== false) {
    try {
      const connResult = inspectConnections({
        since,
        env,
        ...(options.connectionsDir !== undefined ? { connectionsDir: options.connectionsDir } : {}),
        ...(options.connectionData !== undefined ? { connectionData: options.connectionData } : {}),
      })
      const windowPhrase = formatWindowPhrase(options.windowLabel, since)
      const filterPart = program !== null ? normalizeProgramToMapPart(program) : null
      const projected = projectConnectionActivity(connResult, windowPhrase, normalizeProgramToMapPart, filterPart)
      if (projected.connections.length > 0) connections = projected.connections
      if (projected.unmappedByPart.size > 0) unmappedByPart = projected.unmappedByPart
    } catch {
      // Fail open on connection-state metadata errors so archive Activity still loads.
    }
  }

  const layer = buildActivityMapLayer(parts, {
    since,
    ...(options.windowLabel !== undefined ? { windowLabel: options.windowLabel } : {}),
    ...(options.tracehoundUiUrl !== undefined ? { tracehoundUiUrl: options.tracehoundUiUrl } : {}),
    ...(options.checkedAt !== undefined ? { checkedAt: options.checkedAt } : {}),
    ...(connections !== undefined ? { connections } : {}),
    ...(unmappedByPart !== undefined ? { unmappedByPart } : {}),
  })

  return {
    ok: true,
    files: walk.files.length,
    lines: totalParsed,
    parts,
    layer,
  }
}
