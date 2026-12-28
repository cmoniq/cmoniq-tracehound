/**
 * The anonymized export of the archives.
 *
 * The export is built from an allowlist and from nothing else: the numbers that the lines carry,
 * the names of the programs and the hashes of the ids. The code, the paths, the prompts, the
 * hostnames and the secrets of the archives never reach it - the fields of a line are read one
 * key at a time, and every key that is not on the list is left where it is.
 *
 * The payload goes through the redactor of the family (`@cmoniq/cmoniq-redactor`) as the second
 * gate: the allowlist is the first one, the redactor catches whatever the allowlist ever lets
 * through by accident.
 */
import { createHash } from "node:crypto"
import { redactObject } from "@cmoniq/cmoniq-redactor"
import type { ArchiveLine } from "./archives.js"
import { RedactorFailure } from "./refusals.js"

export { RedactorFailure }

/**
 * The keys of the fields the export reads.
 *
 * Every other field of a line stays out of the export: the text of a line may hold a prompt, a
 * path or a piece of code, and none of them belongs in a report that leaves the machine.
 */
const TELEMETRY_KEYS = [
  "tokens_in",
  "tokens_out",
  "bytes_in",
  "bytes_out",
  "cache_read_tokens",
  "cache_write_tokens",
  "cuts",
  "cuts_deferred",
  "duration_ms",
] as const

/** The numbers one group of lines carries. */
interface Telemetry {
  duration_ms: number
  tokens_in: number
  tokens_out: number
  bytes_in: number
  bytes_out: number
  cache_read_tokens: number
  cache_write_tokens: number
  cache_hits: number
  cache_writes: number
  cuts: number
  cuts_deferred: number
  /** True when the line carried a duration; the durations that are missing are not counted. */
  has_duration: boolean
}

function emptyTelemetry(): Telemetry {
  return {
    duration_ms: 0,
    tokens_in: 0,
    tokens_out: 0,
    bytes_in: 0,
    bytes_out: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    cache_hits: 0,
    cache_writes: 0,
    cuts: 0,
    cuts_deferred: 0,
    has_duration: false,
  }
}

/** A number of a field, when the field carries one. */
function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value !== "string") return null
  const trimmed = value.trim()
  if (trimmed === "") return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * The numbers of the fields of a line.
 *
 * The fields are an object in a JSONL archive and the text of the fields in a text archive, so
 * both forms are read; a text field is a list of `key=value` pairs.
 */
export function numericFields(fields: unknown): Record<string, number> {
  const numbers: Record<string, number> = {}
  if (fields === null || fields === undefined) return numbers

  if (typeof fields === "object" && !Array.isArray(fields)) {
    for (const [key, value] of Object.entries(fields as Record<string, unknown>)) {
      const number = toNumber(value)
      if (number !== null) numbers[key] = number
    }
    return numbers
  }

  if (typeof fields === "string") {
    for (const pair of fields.split(/\s+/)) {
      const separator = pair.indexOf("=")
      if (separator <= 0) continue
      const number = toNumber(pair.slice(separator + 1))
      if (number !== null) numbers[pair.slice(0, separator)] = number
    }
  }
  return numbers
}

/** The numbers one line carries, from the keys of the allowlist only. */
function telemetryOf(line: ArchiveLine): Telemetry {
  const fields = numericFields(line.fields)
  const telemetry = emptyTelemetry()
  for (const key of TELEMETRY_KEYS) {
    const value = fields[key]
    if (value === undefined) continue
    telemetry[key] = value
  }
  // A cache hit is a line that read from the cache, a cache write is a line that wrote to it.
  if ((fields.cache_read_tokens ?? 0) > 0) telemetry.cache_hits = 1
  if ((fields.cache_write_tokens ?? 0) > 0) telemetry.cache_writes = 1
  telemetry.has_duration = fields.duration_ms !== undefined
  return telemetry
}

/** The hash of an id: the same id always gives the same name, and the name says nothing. */
export function hashId(id: string): string {
  return createHash("sha256").update(id).digest("hex")
}

/** The numbers of one program in the export. */
export interface ProgramMetrics {
  readonly program: string
  readonly runs: number
  readonly lines: number
  readonly errors: number
  readonly warnings: number
  readonly duration_ms: number
  readonly tokens_in: number
  readonly tokens_out: number
  readonly bytes_in: number
  readonly bytes_out: number
  readonly cache_read_tokens: number
  readonly cache_write_tokens: number
  readonly cache_hits: number
  readonly cache_writes: number
  readonly cuts: number
  readonly cuts_deferred: number
}

/** The numbers of one session or of one trace, named by the hash of its id. */
export interface IdMetrics {
  /** The SHA-256 of the id of the session or of the trace. */
  readonly id: string
  readonly lines: number
  readonly errors: number
  readonly warnings: number
  readonly duration_ms: number
}

/** The export of the archives. */
export interface DiagnosticsExport {
  readonly command: "export-diagnostics"
  /** The export holds no code, no path, no prompt and no secret. */
  readonly anonymized: true
  /** The payload went through the redactor of the family. */
  readonly redacted: true
  readonly counts: {
    readonly programs: number
    readonly runs: number
    readonly lines: number
    readonly errors: number
    readonly warnings: number
    readonly sessions: number
    readonly traces: number
  }
  readonly timings: {
    readonly duration_ms: number
    readonly max_duration_ms: number
    readonly mean_duration_ms: number
    /** The lines that carried a duration. */
    readonly measured: number
  }
  readonly tokens: {
    readonly in: number
    readonly out: number
    readonly total: number
  }
  readonly bytes: {
    readonly in: number
    readonly out: number
    readonly total: number
  }
  readonly cache: {
    readonly read_tokens: number
    readonly write_tokens: number
    readonly hits: number
    readonly writes: number
  }
  readonly cuts: {
    readonly total: number
    readonly deferred: number
  }
  readonly programs: readonly ProgramMetrics[]
  readonly sessions: readonly IdMetrics[]
  readonly traces: readonly IdMetrics[]
}

interface Group {
  lines: number
  errors: number
  warnings: number
  readonly telemetry: Telemetry
  readonly archives: Set<string>
}

function newGroup(): Group {
  return {
    lines: 0,
    errors: 0,
    warnings: 0,
    telemetry: emptyTelemetry(),
    archives: new Set<string>(),
  }
}

function addToGroup(group: Group, line: ArchiveLine, telemetry: Telemetry): void {
  group.lines += 1
  group.archives.add(line.archive)
  if (line.level === "ERROR") group.errors += 1
  if (line.level === "WARN") group.warnings += 1
  group.telemetry.duration_ms += telemetry.duration_ms
  group.telemetry.tokens_in += telemetry.tokens_in
  group.telemetry.tokens_out += telemetry.tokens_out
  group.telemetry.bytes_in += telemetry.bytes_in
  group.telemetry.bytes_out += telemetry.bytes_out
  group.telemetry.cache_read_tokens += telemetry.cache_read_tokens
  group.telemetry.cache_write_tokens += telemetry.cache_write_tokens
  group.telemetry.cache_hits += telemetry.cache_hits
  group.telemetry.cache_writes += telemetry.cache_writes
  group.telemetry.cuts += telemetry.cuts
  group.telemetry.cuts_deferred += telemetry.cuts_deferred
}

function programMetricsOf(program: string, group: Group): ProgramMetrics {
  return {
    program,
    runs: group.archives.size,
    lines: group.lines,
    errors: group.errors,
    warnings: group.warnings,
    duration_ms: group.telemetry.duration_ms,
    tokens_in: group.telemetry.tokens_in,
    tokens_out: group.telemetry.tokens_out,
    bytes_in: group.telemetry.bytes_in,
    bytes_out: group.telemetry.bytes_out,
    cache_read_tokens: group.telemetry.cache_read_tokens,
    cache_write_tokens: group.telemetry.cache_write_tokens,
    cache_hits: group.telemetry.cache_hits,
    cache_writes: group.telemetry.cache_writes,
    cuts: group.telemetry.cuts,
    cuts_deferred: group.telemetry.cuts_deferred,
  }
}

function idMetricsOf(id: string, group: Group): IdMetrics {
  return {
    id: hashId(id),
    lines: group.lines,
    errors: group.errors,
    warnings: group.warnings,
    duration_ms: group.telemetry.duration_ms,
  }
}

/** The group of a key, created when the key is seen for the first time. */
function groupFor(groups: Map<string, Group>, key: string): Group {
  const group = groups.get(key)
  if (group) return group
  const fresh = newGroup()
  groups.set(key, fresh)
  return fresh
}

/** Streaming aggregator for allowlist-only diagnostics exports. */
export interface ExportAccumulator {
  add(line: ArchiveLine): void
  finish(limit: number): DiagnosticsExport
}

/** Creates a constant-line-overhead accumulator that aggregates lines in one pass. */
export function createExportAccumulator(): ExportAccumulator {
  const programs = new Map<string, Group>()
  const sessions = new Map<string, Group>()
  const traces = new Map<string, Group>()
  const totals = newGroup()
  let measured = 0
  let maxDuration = 0

  return {
    add(line: ArchiveLine): void {
      const telemetry = telemetryOf(line)
      addToGroup(totals, line, telemetry)
      addToGroup(groupFor(programs, line.program), line, telemetry)
      if (line.sessionKey !== null) {
        addToGroup(groupFor(sessions, line.sessionKey), line, telemetry)
      }
      if (line.trace !== null) {
        addToGroup(groupFor(traces, line.trace), line, telemetry)
      }
      if (telemetry.has_duration) {
        measured += 1
        if (telemetry.duration_ms > maxDuration) maxDuration = telemetry.duration_ms
      }
    },
    finish(limit: number): DiagnosticsExport {
      const programList = [...programs.entries()]
        .map(([program, group]) => programMetricsOf(program, group))
        .sort((left, right) => (left.program < right.program ? -1 : left.program > right.program ? 1 : 0))

      const idList = (groups: Map<string, Group>): IdMetrics[] =>
        [...groups.entries()]
          .map(([id, group]) => idMetricsOf(id, group))
          .sort((left, right) => right.lines - left.lines || (left.id < right.id ? -1 : 1))

      const meanDuration =
        measured === 0 ? 0 : Math.round(totals.telemetry.duration_ms / measured)

      return {
        command: "export-diagnostics",
        anonymized: true,
        redacted: true,
        counts: {
          programs: programs.size,
          runs: totals.archives.size,
          lines: totals.lines,
          errors: totals.errors,
          warnings: totals.warnings,
          sessions: sessions.size,
          traces: traces.size,
        },
        timings: {
          duration_ms: totals.telemetry.duration_ms,
          max_duration_ms: maxDuration,
          mean_duration_ms: meanDuration,
          measured,
        },
        tokens: {
          in: totals.telemetry.tokens_in,
          out: totals.telemetry.tokens_out,
          total: totals.telemetry.tokens_in + totals.telemetry.tokens_out,
        },
        bytes: {
          in: totals.telemetry.bytes_in,
          out: totals.telemetry.bytes_out,
          total: totals.telemetry.bytes_in + totals.telemetry.bytes_out,
        },
        cache: {
          read_tokens: totals.telemetry.cache_read_tokens,
          write_tokens: totals.telemetry.cache_write_tokens,
          hits: totals.telemetry.cache_hits,
          writes: totals.telemetry.cache_writes,
        },
        cuts: {
          total: totals.telemetry.cuts,
          deferred: totals.telemetry.cuts_deferred,
        },
        programs: programList.slice(0, limit),
        sessions: idList(sessions).slice(0, limit),
        traces: idList(traces).slice(0, limit),
      }
    },
  }
}

/** The export of the selected lines, before redaction. */
export function buildExport(lines: readonly ArchiveLine[], limit: number): DiagnosticsExport {
  const accumulator = createExportAccumulator()
  for (const line of lines) accumulator.add(line)
  return accumulator.finish(limit)
}

/** Passes a built diagnostics export through the family redactor. */
export function redactExport(report: DiagnosticsExport): DiagnosticsExport {
  try {
    return redactObject(report) as DiagnosticsExport
  } catch (cause) {
    throw new RedactorFailure(cause)
  }
}

/** The allowlist-only export, scrubbed by the family redactor. */
export function anonymizedExport(lines: readonly ArchiveLine[], limit: number): DiagnosticsExport {
  return redactExport(buildExport(lines, limit))
}
