/**
 * The result of a command, as JSON and as text.
 *
 * The JSON goes to stdout for the agents and the tools, the text goes to stdout for a reader.
 */
import type { DiagnosticsExport } from "./diagnostics.js"
import type { LinesResult, QueryResult, RunsResult, SummaryResult } from "./queries.js"

/** The result as JSON, the machine-readable form of a command (SRQ-HRN-104). */
export function renderJson(result: QueryResult): string {
  return JSON.stringify(result, null, 2)
}

/** The header of a result: what it is, how much of it is in the answer, and where it came from. */
function header(result: {
  readonly command: string
  readonly count: number
  readonly total: number
  readonly dir: string
}): string {
  return `${result.command}: ${result.count} of ${result.total} (dir: ${result.dir})`
}

function renderRuns(result: RunsResult): string[] {
  const lines = result.runs.map(
    (run) =>
      `${run.program}  ${run.triage_status}  ${run.start}  ${run.archive}  ` +
      `${run.lines} lines, ${run.errors} errors, ${run.warnings} warnings ` +
      `(${run.categories.failure} failures, ${run.categories.refusal} refusals, ${run.categories.chatter} chatter)  ` +
      `build ${run.build_id}` +
      (run.build_status === "superseded" ? " [old build]" : ""),
  )
  return [header(result), ...lines]
}

function renderLanes(result: LinesResult): string[] {
  if (result.lanes === undefined) return []
  const lines = result.lanes.map(
    (lane) =>
      `${lane.tool}  ${lane.status}  ${lane.duration_ms} ms` +
      (lane.reason === null ? "" : `  (${lane.reason})`),
  )
  return ["lanes:", ...lines]
}

function renderLines(result: LinesResult): string[] {
  const lines = result.lines.map((line) => {
    const tags = [
      ...(line.category ? [`[${line.category}]`] : []),
      ...(line.build_status === "superseded" ? ["[old build]"] : []),
    ]
    const prefix = tags.length > 0 ? `${tags.join(" ")}  ` : ""
    return `${line.timestamp}  ${line.level}  ${prefix}${line.program}  ${line.event ?? "-"}  ${line.message}`
  })
  const summaryLines: string[] = []
  if (result.categories) {
    summaryLines.push(
      `categories: ${result.categories.failure} failures, ${result.categories.refusal} refusals, ${result.categories.chatter} chatter`,
    )
  }
  if (result.freshness) {
    summaryLines.push(
      `freshness: ${result.freshness.current} current, ${result.freshness.superseded} superseded, ${result.freshness.unknown} unknown`,
    )
  }
  return [header(result), `builds: ${result.build_ids.join(", ")}`, ...summaryLines, ...lines, ...renderLanes(result)]
}

function renderSummary(result: SummaryResult): string[] {
  const lines = result.programs.map(
    (program) =>
      `${program.program}  ${program.triage_status}  ${program.lines} lines, ` +
      `${program.errors} errors, ${program.warnings} warnings ` +
      `(${program.categories.failure} failures, ${program.categories.refusal} refusals, ${program.categories.chatter} chatter)  ` +
      `${program.start} .. ${program.end}`,
  )
  const totals =
    `total: ${result.totals.lines} lines in ${result.totals.runs} runs, ` +
    `${result.totals.errors} errors, ${result.totals.warnings} warnings ` +
    `(${result.totals.categories.failure} failures, ${result.totals.categories.refusal} refusals, ${result.totals.categories.chatter} chatter; ` +
    `${result.totals.freshness.current} current, ${result.totals.freshness.superseded} superseded, ${result.totals.freshness.unknown} unknown)`
  return [header(result), ...lines, totals]
}

/** The export as text: the numbers of the machines, never the content of the archives. */
function renderExport(result: DiagnosticsExport): string[] {
  const programs = result.programs.map(
    (program) =>
      `${program.program}  ${program.lines} lines, ${program.errors} errors, ` +
      `${program.warnings} warnings, ${program.duration_ms} ms, ` +
      `${program.tokens_in + program.tokens_out} tokens, ` +
      `${program.bytes_in + program.bytes_out} bytes, ` +
      `${program.cuts} cuts`,
  )
  return [
    `export-diagnostics: ${result.counts.programs} programs, ${result.counts.lines} lines (anonymized)`,
    "programs:",
    ...programs,
    `totals: ${result.counts.runs} runs, ${result.counts.lines} lines, ` +
      `${result.counts.errors} errors, ${result.counts.warnings} warnings, ` +
      `${result.counts.sessions} sessions, ${result.counts.traces} traces`,
    `timings: ${result.timings.duration_ms} ms in ${result.timings.measured} measured calls, ` +
      `max ${result.timings.max_duration_ms} ms, mean ${result.timings.mean_duration_ms} ms`,
    `tokens: ${result.tokens.in} in, ${result.tokens.out} out, ${result.tokens.total} total`,
    `bytes: ${result.bytes.in} in, ${result.bytes.out} out, ${result.bytes.total} total`,
    `cache: ${result.cache.read_tokens} tokens read, ${result.cache.write_tokens} tokens written, ` +
      `${result.cache.hits} hits, ${result.cache.writes} writes`,
    `cuts: ${result.cuts.total} total, ${result.cuts.deferred} deferred`,
  ]
}

/** The result as text, one line per entry. */
export function renderText(result: QueryResult): string {
  if (result.command === "runs") return renderRuns(result).join("\n")
  if (result.command === "summary") return renderSummary(result).join("\n")
  if (result.command === "export-diagnostics") return renderExport(result).join("\n")
  return renderLines(result).join("\n")
}
