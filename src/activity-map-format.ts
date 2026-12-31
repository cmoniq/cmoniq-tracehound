/**
 * Pure formatting and loopback UI URL resolution helpers for `tracehound`'s
 * `@cmoniq/cmoniq-map` `Activity` layer (`SRQ-TRH-017`).
 */
import { cmoniqToolsPath, readCmoniqUiUrls } from "@cmoniq/cmoniq-config"
import type { ConnectionLayerEntry, LayerDetail, LayerEntry, LayerSnapshot, LayerState } from "@cmoniq/cmoniq-map"
import type { ConnectionsResult } from "./connections.js"

/** Explicit `--since` token meaning unbounded archive history for `map-layer`. */
export const ALL_ACTIVITY_WINDOW = "all"

const TRACEHOUND_PRO_TOOL_KEY = "tracehound-pro"
const RELATIVE_WINDOW_RE = /^\d+(?:s|m|h|d|w)$/

/** Allowlisted per-part activity counts for one archive scan window. */
export interface PartActivityCounts {
  readonly part: string
  readonly runs: number
  readonly errors: number
  readonly currentErrors: number
  readonly oldBuildErrors: number
  readonly unknownBuildErrors: number
  readonly warnings: number
}

function formatNumber(value: number): string {
  return value.toLocaleString("en-US")
}

export function formatCount(value: number, singular: string, plural: string): string {
  return `${formatNumber(value)} ${value === 1 ? singular : plural}`
}

export function formatWindowPhrase(
  windowLabel: string | undefined,
  since: Date | null | undefined,
): string {
  if (windowLabel !== undefined) {
    const trimmed = windowLabel.trim()
    const lower = trimmed.toLowerCase()
    if (trimmed === "" || lower === ALL_ACTIVITY_WINDOW || lower === "all time") return ""
    if (lower.startsWith("in ") || lower.startsWith("since ")) return trimmed
    if (RELATIVE_WINDOW_RE.test(trimmed)) return `in ${trimmed}`
    return `since ${trimmed}`
  }
  if (since !== null && since !== undefined) {
    return `since ${since.toISOString()}`
  }
  return ""
}

function formatErrorBuildSummary(counts: PartActivityCounts): string {
  if (counts.errors === 0) return ""
  if (counts.oldBuildErrors === counts.errors) {
    return counts.errors === 1
      ? " (from older build)"
      : ` (all ${formatNumber(counts.oldBuildErrors)} from older build)`
  }
  if (counts.currentErrors === counts.errors) {
    return counts.errors === 1
      ? " (on current build)"
      : ` (all ${formatNumber(counts.currentErrors)} on current build)`
  }
  const segments: string[] = []
  if (counts.currentErrors > 0) segments.push(`${formatNumber(counts.currentErrors)} current build`)
  if (counts.oldBuildErrors > 0) segments.push(`${formatNumber(counts.oldBuildErrors)} older build`)
  if (counts.unknownBuildErrors > 0) segments.push(`${formatNumber(counts.unknownBuildErrors)} unknown build`)
  return segments.length > 0 ? ` (${segments.join(", ")})` : ""
}

export function formatPartSummaryText(counts: PartActivityCounts, windowPhrase: string): string {
  const runsText = formatCount(counts.runs, "run", "runs")
  const errorsText = formatCount(counts.errors, "error", "errors")
  const windowSuffix = windowPhrase.length > 0 ? ` ${windowPhrase}` : ""
  return `${runsText}, ${errorsText}${windowSuffix}${formatErrorBuildSummary(counts)}`
}

export function formatPartDetails(
  counts: PartActivityCounts,
  windowPhrase: string,
): readonly LayerDetail[] {
  const details: LayerDetail[] = [
    {
      label: "Runs",
      text: `${formatCount(counts.runs, "run", "runs")}${windowPhrase.length > 0 ? ` ${windowPhrase}` : ""}`,
      state: "ok",
    },
  ]
  if (counts.errors === 0) {
    details.push({ label: "Errors", text: "0 errors", state: "ok" })
  } else {
    details.push({
      label: "Current build errors",
      text: formatCount(counts.currentErrors, "error", "errors"),
      state: counts.currentErrors > 0 ? "failed" : "ok",
    })
    details.push({
      label: "Older build errors",
      text:
        counts.oldBuildErrors > 0
          ? `${formatCount(counts.oldBuildErrors, "error", "errors")} (superseded)`
          : "0 errors",
      state: counts.oldBuildErrors > 0 ? "attention" : "ok",
    })
    if (counts.unknownBuildErrors > 0) {
      details.push({
        label: "Unknown build errors",
        text: formatCount(counts.unknownBuildErrors, "error", "errors"),
        state: "failed",
      })
    }
  }
  if (counts.warnings > 0) {
    details.push({
      label: "Warnings",
      text: formatCount(counts.warnings, "warning", "warnings"),
      state: "attention",
    })
  }
  return details
}

export function buildPartLink(part: string, tracehoundUiUrl: string | undefined): string | undefined {
  if (tracehoundUiUrl === undefined) return undefined
  const hash = `#view=inbox&program=${encodeURIComponent(part)}`
  const base = tracehoundUiUrl.trim().replace(/\/+$/, "")
  return base.length > 0 ? `${base}/${hash}` : hash
}

/**
 * Look up `tracehound-pro`'s registered loopback UI URL from `cmoniq-tools.json`.
 * Returns `undefined` in a clean environment without `tracehound-pro` or when unreadable.
 */
export function resolveRegisteredTracehoundUiUrl(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  try {
    const urls = readCmoniqUiUrls(cmoniqToolsPath(env))
    return urls[TRACEHOUND_PRO_TOOL_KEY]
  } catch {
    return undefined
  }
}

/** Projected edge liveness marks and per-part unmapped call counts for the Activity layer. */
export interface ProjectedConnectionActivity {
  readonly connections: readonly ConnectionLayerEntry[]
  readonly unmappedByPart: ReadonlyMap<string, number>
}

function formatUtcTimestamp(rawIso: string): string {
  const ms = Date.parse(rawIso)
  if (!Number.isFinite(ms)) return "recently"
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z")
}

/** Build a count-only detail row for unmapped runtime calls (never includes raw URLs or paths). */
export function formatUnmappedConnectionsDetail(count: number, windowPhrase: string): LayerDetail {
  const windowSuffix = windowPhrase.length > 0 ? ` ${windowPhrase}` : ""
  return {
    label: "Unmapped connections",
    text: `${formatCount(count, "unmapped connection", "unmapped connections")} recorded${windowSuffix}`,
    state: "attention",
  }
}

/**
 * Project `tracehound connections` runtime classification into map edge marks (`connections[]`)
 * and per-part unmapped call counts (`unmappedByPart`).
 *
 * - Mapped recorded calls → `state: "ok"` (`Recorded <window> (last <UTC>)`)
 * - Declaration-proven silent `here` edges → `state: "attention"` (`No recorded calls <window> (here)`)
 * - Unmapped recorded calls → count-only per calling part (never emits raw endpoints/paths)
 */
export function projectConnectionActivity(
  result: ConnectionsResult,
  windowPhrase: string,
  normalizePart: (raw: string) => string,
  filterPart: string | null = null,
): ProjectedConnectionActivity {
  const windowSuffix = windowPhrase.length > 0 ? ` ${windowPhrase}` : ""
  const recordedByEdge = new Map<string, ConnectionLayerEntry>()
  const unmappedByPart = new Map<string, number>()

  for (const entry of result.recorded) {
    const from = normalizePart(entry.mappedFrom ?? entry.from)
    if (!entry.mapped) {
      if (filterPart !== null && from !== filterPart) continue
      unmappedByPart.set(from, (unmappedByPart.get(from) ?? 0) + 1)
      continue
    }
    const to = normalizePart(entry.mappedTo ?? entry.to)
    if (filterPart !== null && from !== filterPart && to !== filterPart) continue
    const key = `${from}\0${to}\0${entry.type}`
    if (recordedByEdge.has(key)) continue
    recordedByEdge.set(key, {
      from,
      to,
      type: entry.type,
      state: "ok",
      text: `Recorded${windowSuffix} (last ${formatUtcTimestamp(entry.at)})`,
    })
  }

  const allConnections: ConnectionLayerEntry[] = [...recordedByEdge.values()]
  for (const entry of result.unrecorded) {
    const from = normalizePart(entry.from)
    const to = normalizePart(entry.to)
    if (filterPart !== null && from !== filterPart && to !== filterPart) continue
    const key = `${from}\0${to}\0${entry.type}`
    if (recordedByEdge.has(key)) continue
    allConnections.push({
      from,
      to,
      type: entry.type,
      state: "attention",
      text: `No recorded calls${windowSuffix} (here)`,
    })
  }

  allConnections.sort(
    (left, right) =>
      left.from.localeCompare(right.from) ||
      left.to.localeCompare(right.to) ||
      left.type.localeCompare(right.type),
  )

  return { connections: allConnections, unmappedByPart }
}

/**
 * Derive the map part badge state from current-build vs superseded older-build errors.
 *
 * Active errors on current or unstamped (`unknown`) builds are `"failed"`; errors occurring
 * strictly on superseded older builds are `"attention"`; zero errors are `"ok"`.
 */
export function activityPartLayerState(counts: PartActivityCounts): LayerState {
  if (counts.currentErrors > 0 || counts.unknownBuildErrors > 0) return "failed"
  if (counts.oldBuildErrors > 0) return "attention"
  return "ok"
}

/** Build sorted per-part `LayerEntry[]` merging archive counts with optional unmapped connection counts. */
export function buildActivityLayerEntries(
  parts: readonly PartActivityCounts[],
  options: {
    readonly windowPhrase: string
    readonly tracehoundUiUrl?: string
    readonly unmappedByPart?: ReadonlyMap<string, number>
  },
): readonly LayerEntry[] {
  const { windowPhrase, tracehoundUiUrl, unmappedByPart } = options
  const windowSuffix = windowPhrase.length > 0 ? ` ${windowPhrase}` : ""
  const seenParts = new Set<string>()
  const entries: LayerEntry[] = []

  for (const counts of [...parts].sort((left, right) => left.part.localeCompare(right.part))) {
    seenParts.add(counts.part)
    const unmappedCount = unmappedByPart?.get(counts.part) ?? 0
    const baseState = activityPartLayerState(counts)
    const state: LayerState = baseState === "ok" && unmappedCount > 0 ? "attention" : baseState
    const link = buildPartLink(counts.part, tracehoundUiUrl)
    const details = [
      ...formatPartDetails(counts, windowPhrase),
      ...(unmappedCount > 0 ? [formatUnmappedConnectionsDetail(unmappedCount, windowPhrase)] : []),
    ]
    entries.push({
      part: counts.part,
      state,
      text: formatPartSummaryText(counts, windowPhrase),
      ...(link !== undefined ? { link } : {}),
      details,
    })
  }

  if (unmappedByPart) {
    for (const [part, count] of [...unmappedByPart.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (count <= 0 || seenParts.has(part)) continue
      const link = buildPartLink(part, tracehoundUiUrl)
      entries.push({
        part,
        state: "attention",
        text: `0 runs, ${formatCount(count, "unmapped connection", "unmapped connections")}${windowSuffix}`,
        ...(link !== undefined ? { link } : {}),
        details: [formatUnmappedConnectionsDetail(count, windowPhrase)],
      })
    }
    entries.sort((left, right) => left.part.localeCompare(right.part))
  }

  return entries
}

/** Render a concise human-readable text view of the Activity `LayerSnapshot` for CLI stdout. */
export function renderActivityMapLayerText(layer: LayerSnapshot): string {
  const header = `${layer.name} layer (${layer.status}, ${formatCount(layer.entries.length, "part", "parts")}):`
  const lines: string[] = [header]
  if (layer.entries.length === 0) {
    lines.push(layer.reason ? `  ${layer.reason}` : "  (no activity in window)")
  } else {
    for (const entry of layer.entries) {
      lines.push(`  [${entry.state}] ${entry.part}: ${entry.text}`)
    }
  }
  if (layer.connections && layer.connections.length > 0) {
    lines.push(`Connections (${formatCount(layer.connections.length, "edge", "edges")}):`)
    for (const conn of layer.connections) {
      lines.push(`  [${conn.state}] ${conn.from} -> ${conn.to} (${conn.type}): ${conn.text}`)
    }
  }
  return lines.join("\n")
}
