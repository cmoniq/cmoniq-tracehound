/**
 * Compare connections recorded at runtime by `@cmoniq/cmoniq-logging` with the shared interface
 * map (SRQ-TRH-018).
 *
 * Reads the per-connection files written below `$XDG_STATE_HOME/cmoniq/connections`, matches each
 * recorded call against the public map plus optional personal extension by part name or address
 * (honoring Pro-package aliases and loopback equivalence), and lists declaration-proven connections
 * whose `place` is `here` that were not recorded within the requested window.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  cmoniqToolsPath,
  readCmoniqUiUrls,
  readConnectionData,
  xdgStateHome,
  type ConnectionData,
} from "@cmoniq/cmoniq-config"
import {
  CMONIQ_TOOL_IDS,
  createPublicMap,
  isDeclarationProvenConnection,
  isSameValue,
  mergeMaps,
  parseAddress,
  resolveConnectionMap,
  withoutProSuffix,
  type ConnectionPlace,
  type MapDocument,
  type MapOverlay,
  type PlacedConnection,
} from "@cmoniq/cmoniq-map"

const CONNECTIONS_SUBDIR = join("cmoniq", "connections")
const URL_TOKEN_PATTERN = /https?:\/\/[^\s,)]+/gi
const HOST_PORT_PATTERN = /(?:^|[\s,(])((?:[a-zA-Z0-9-]+\.)*[a-zA-Z0-9-]+:\d+)(?:\/[^\s,)]*)?/g

/** One connection recorded by cmon-logging and classified against the shared map. */
export interface RecordedConnectionEntry {
  readonly from: string
  readonly to: string
  readonly type: string
  readonly at: string
  readonly mapped: boolean
  readonly place?: ConnectionPlace
  readonly mappedFrom?: string
  readonly mappedTo?: string
}

/** One declaration-proven `here` connection on the map that was not recorded within the window. */
export interface UnrecordedConnectionEntry {
  readonly from: string
  readonly to: string
  readonly type: string
  readonly place: "here"
  readonly recommended?: true
}

/** Structured result of `tracehound connections [--since <window>] [--json]`. */
export interface ConnectionsResult {
  readonly command: "connections"
  readonly dir: string
  readonly since: string | null
  readonly extension: {
    readonly state: string
    readonly reason?: string
  }
  readonly recorded: readonly RecordedConnectionEntry[]
  readonly unrecorded: readonly UnrecordedConnectionEntry[]
}

/** Options for `inspectConnections`. */
export interface InspectConnectionsOptions {
  readonly since?: Date | null
  readonly env?: NodeJS.ProcessEnv
  readonly connectionsDir?: string
  readonly connectionData?: ConnectionData
  readonly baseMap?: MapDocument
  readonly uiUrls?: Readonly<Record<string, string>>
}

interface RawRecordedConnection {
  readonly from: string
  readonly to: string
  readonly type: string
  readonly at: string
  readonly atMs: number
}

/** Default directory where cmon-logging stores per-connection call timestamps. */
export function defaultConnectionsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(xdgStateHome(env), CONNECTIONS_SUBDIR)
}

function readRecordedFiles(dir: string, since: Date | null): readonly RawRecordedConnection[] {
  if (!existsSync(dir)) return []
  const entries = readdirSync(dir, { withFileTypes: true })
  const records: RawRecordedConnection[] = []
  const cutoffMs = since ? since.getTime() : null

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue
    let raw: unknown
    try {
      raw = JSON.parse(readFileSync(join(dir, entry.name), "utf8"))
    } catch {
      continue
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue
    const obj = raw as Record<string, unknown>
    if (
      typeof obj.from !== "string" ||
      typeof obj.to !== "string" ||
      typeof obj.type !== "string" ||
      typeof obj.at !== "string"
    ) {
      continue
    }
    const atMs = Date.parse(obj.at)
    if (!Number.isFinite(atMs)) continue
    if (cutoffMs !== null && atMs < cutoffMs) continue
    records.push({ from: obj.from, to: obj.to, type: obj.type, at: obj.at, atMs })
  }

  return records.sort(
    (a, b) =>
      b.atMs - a.atMs ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to) ||
      a.type.localeCompare(b.type),
  )
}

function extractCandidateAddresses(text: string | undefined, connectionType: string): string[] {
  if (!text) return []
  const addresses: string[] = []
  for (const match of text.matchAll(URL_TOKEN_PATTERN)) {
    const cleaned = match[0].replace(/[.,;]+$/, "")
    if (parseAddress(cleaned) !== null) addresses.push(cleaned)
  }
  if (connectionType === "http") {
    for (const match of text.matchAll(HOST_PORT_PATTERN)) {
      const hostPort = match[1]
      if (!hostPort) continue
      const candidate = `http://${hostPort}`
      if (parseAddress(candidate) !== null) addresses.push(candidate)
    }
  }
  return addresses
}

function readUiUrlsSafely(env: NodeJS.ProcessEnv): Readonly<Record<string, string>> {
  try {
    return readCmoniqUiUrls(cmoniqToolsPath(env))
  } catch {
    return {}
  }
}

interface MatchCandidate {
  readonly index: number
  readonly connection: PlacedConnection
  readonly fromNorm: string
  readonly toNorm: string
  readonly settingAddresses: readonly string[]
  readonly otherAddresses: readonly string[]
}

function rankPlace(place: ConnectionPlace): number {
  if (place === "here") return 0
  if (place === "elsewhere") return 1
  return 2
}

function matchRecordedConnection(
  record: RawRecordedConnection,
  candidates: readonly MatchCandidate[],
  tools: ReadonlySet<string>,
): { readonly index: number; readonly connection: PlacedConnection; readonly matchedByAddress: boolean } | null {
  const fromNorm = withoutProSuffix(record.from, tools)
  const toNorm = withoutProSuffix(record.to, tools)

  // 1. Exact part match (with Pro-package normalization).
  for (const candidate of candidates) {
    if (
      candidate.connection.type === record.type &&
      candidate.fromNorm === fromNorm &&
      candidate.toNorm === toNorm
    ) {
      return { index: candidate.index, connection: candidate.connection, matchedByAddress: false }
    }
  }

  // 2. Address match on `to` (e.g. connectTo(endpoint, "http", [...])).
  if (parseAddress(record.to) !== null) {
    const hits = candidates
      .filter((candidate) => candidate.connection.type === record.type && candidate.fromNorm === fromNorm)
      .flatMap((candidate) => {
        if (candidate.settingAddresses.some((addr) => isSameValue(record.to, addr))) {
          return [{ candidate, priority: 0 }]
        }
        if (candidate.otherAddresses.some((addr) => isSameValue(record.to, addr))) {
          return [{ candidate, priority: 1 }]
        }
        return []
      })
      .sort((a, b) => a.priority - b.priority || rankPlace(a.candidate.connection.place) - rankPlace(b.candidate.connection.place))

    if (hits.length > 0) {
      const best = hits[0]!.candidate
      return { index: best.index, connection: best.connection, matchedByAddress: true }
    }
  }

  // 3. Address match on `from` (e.g. connectFrom(address, type)).
  if (parseAddress(record.from) !== null) {
    const hits = candidates
      .filter((candidate) => candidate.connection.type === record.type && candidate.toNorm === toNorm)
      .flatMap((candidate) => {
        if (candidate.settingAddresses.some((addr) => isSameValue(record.from, addr))) {
          return [{ candidate, priority: 0 }]
        }
        if (candidate.otherAddresses.some((addr) => isSameValue(record.from, addr))) {
          return [{ candidate, priority: 1 }]
        }
        return []
      })
      .sort((a, b) => a.priority - b.priority || rankPlace(a.candidate.connection.place) - rankPlace(b.candidate.connection.place))

    if (hits.length > 0) {
      const best = hits[0]!.candidate
      return { index: best.index, connection: best.connection, matchedByAddress: true }
    }
  }

  return null
}

/** Compare recorded cmon-logging connection files against the shared interface map (SRQ-TRH-018). */
export function inspectConnections(options: InspectConnectionsOptions = {}): ConnectionsResult {
  const env = options.env ?? process.env
  const since = options.since ?? null
  const dir = options.connectionsDir ?? defaultConnectionsDir(env)
  const baseMap = options.baseMap ?? createPublicMap()
  const data = options.connectionData ?? readConnectionData(env)
  const uiUrls = options.uiUrls ?? readUiUrlsSafely(env)
  const extensionOverlay = data.extension.map as MapOverlay | null
  const merged = mergeMaps(baseMap, extensionOverlay)
  const connectionMap = resolveConnectionMap(data, baseMap)

  const tools = new Set<string>([
    ...CMONIQ_TOOL_IDS,
    ...baseMap.tools.components.filter((p) => p.scope === "cmoniq").map((p) => p.id),
    ...Object.keys(baseMap.tools.libraries ?? {}),
  ])

  const partAtById = new Map<string, string>()
  for (const part of merged.tools.components) {
    if (part.at) partAtById.set(part.id, part.at)
  }

  const candidates: MatchCandidate[] = connectionMap.connections.map((connection, index) => {
    const settingAddresses: string[] = []
    for (const setting of connection.settings ?? []) {
      if (typeof setting.value === "string" && parseAddress(setting.value) !== null) {
        settingAddresses.push(setting.value)
      }
    }
    const otherAddresses: string[] = [
      ...extractCandidateAddresses(connection.at, connection.type),
      ...extractCandidateAddresses(partAtById.get(connection.to), connection.type),
    ]
    const toUiUrl = uiUrls[connection.to] ?? uiUrls[withoutProSuffix(connection.to, tools)]
    if (connection.type === "http" && toUiUrl && parseAddress(toUiUrl) !== null) {
      otherAddresses.push(toUiUrl)
    }

    return {
      index,
      connection,
      fromNorm: withoutProSuffix(connection.from, tools),
      toNorm: withoutProSuffix(connection.to, tools),
      settingAddresses,
      otherAddresses,
    }
  })

  const rawRecords = readRecordedFiles(dir, since)
  const matchedIndices = new Set<number>()
  const recorded: RecordedConnectionEntry[] = []

  for (const record of rawRecords) {
    const match = matchRecordedConnection(record, candidates, tools)
    if (match !== null) {
      matchedIndices.add(match.index)
      recorded.push({
        from: record.from,
        to: record.to,
        type: record.type,
        at: record.at,
        mapped: true,
        place: match.connection.place,
        ...(match.matchedByAddress && match.connection.from !== record.from ? { mappedFrom: match.connection.from } : {}),
        ...(match.matchedByAddress ? { mappedTo: match.connection.to } : {}),
      })
    } else {
      recorded.push({
        from: record.from,
        to: record.to,
        type: record.type,
        at: record.at,
        mapped: false,
      })
    }
  }

  const unrecorded: UnrecordedConnectionEntry[] = []
  connectionMap.connections.forEach((connection, index) => {
    if (connection.place !== "here") return
    if (matchedIndices.has(index)) return
    if (!isDeclarationProvenConnection(connection, baseMap)) return
    unrecorded.push({
      from: connection.from,
      to: connection.to,
      type: connection.type,
      place: "here",
      ...(connection.recommended ? { recommended: true as const } : {}),
    })
  })

  unrecorded.sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.type.localeCompare(b.type),
  )

  return {
    command: "connections",
    dir,
    since: since ? since.toISOString() : null,
    extension: {
      state: data.extension.state,
      ...(data.extension.state === "invalid" ? { reason: data.extension.reason } : {}),
    },
    recorded,
    unrecorded,
  }
}

/** Render human-readable output for `tracehound connections`. */
export function renderConnections(result: ConnectionsResult): string {
  const sinceSuffix = result.since ? `, since: ${result.since}` : ""
  const lines: string[] = [
    `connections: ${result.recorded.length} recorded, ${result.unrecorded.length} unrecorded (dir: ${result.dir}${sinceSuffix})`,
  ]
  if (result.extension.state === "invalid") {
    lines.push(`extension: invalid (${result.extension.reason ?? "unreadable"})`)
  }
  lines.push("recorded:")
  if (result.recorded.length === 0) {
    lines.push("  (none)")
  } else {
    for (const entry of result.recorded) {
      const mapping = entry.mapped
        ? `mapped (${entry.place})${entry.mappedTo ? ` -> ${entry.mappedTo}` : ""}`
        : "unmapped"
      lines.push(`  ${entry.at}  ${entry.from} -> ${entry.to}  ${entry.type}  ${mapping}`)
    }
  }
  lines.push("unrecorded (here, declaration-proven):")
  if (result.unrecorded.length === 0) {
    lines.push("  (none)")
  } else {
    for (const entry of result.unrecorded) {
      const rec = entry.recommended ? " [recommended]" : ""
      lines.push(`  ${entry.from} -> ${entry.to}  ${entry.type}  ${entry.place}${rec}`)
    }
  }
  return lines.join("\n")
}
