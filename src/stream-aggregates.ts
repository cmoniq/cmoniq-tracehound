/**
 * Streaming aggregation facade (`runs`, `summary`, `export-diagnostics`) over pre-filtered
 * cmon-logging archives without retaining individual `ArchiveLine` objects in memory.
 */
import { createStreamBuffer, streamArchiveFile } from "./archives.js"
import { createExportAccumulator, redactExport, type DiagnosticsExport } from "./diagnostics.js"

export { streamRuns } from "./stream-runs.js"
export { streamSummary } from "./stream-summary.js"

/** Streams archive files directly into the allowlist-only diagnostics accumulator. */
export function streamDiagnostics(
  root: string,
  files: readonly string[],
  since: Date | null,
  program: string | null,
  limit: number,
): { result: DiagnosticsExport; lines: number } {
  const sinceMs = since?.getTime() ?? null
  const accumulator = createExportAccumulator()
  const readBuffer = createStreamBuffer()
  let totalParsed = 0

  for (const file of files) {
    const stats = streamArchiveFile(
      root,
      file,
      (line) => {
        if (sinceMs !== null && (line.time === null || line.time < sinceMs)) return
        if (program !== null && line.program !== program) return
        accumulator.add(line)
      },
      undefined,
      readBuffer,
    )
    totalParsed += stats.parsed
  }
  return { lines: totalParsed, result: redactExport(accumulator.finish(limit)) }
}
