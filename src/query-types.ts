/** Shared query context and result shapes for `tracehound` archive queries. */
import type { ToolUiLink } from "@cmoniq/cmoniq-config"
import type { ArchiveKind, ArchiveLine } from "./archives.js"
import type { BuildFreshness, CategoryCounts, FreshnessCounts, ProblemCategory, TriageStatus } from "./classify.js"
import type { DiagnosticsExport } from "./diagnostics.js"
import type { LaneResult } from "./siblings.js"

/** What every query needs: the lines that were read and the filters of the command line. */
export interface QueryContext {
  readonly root: string
  readonly lines: readonly ArchiveLine[]
  readonly since: Date | null
  readonly program: string | null
  readonly limit: number
  readonly category?: ProblemCategory | null
  readonly hideOldBuilds?: boolean
  readonly env?: NodeJS.ProcessEnv
}

/** One line of the result. */
export interface LineRecord {
  readonly timestamp: string
  readonly level: string
  readonly program: string
  readonly archive: string
  readonly event: string | null
  readonly message: string
  readonly trace: string | null
  readonly session: string | null
  readonly fields: unknown
  readonly category?: ProblemCategory
  readonly build_id?: string
  readonly build_status?: BuildFreshness
}

/** One run of the result. */
export interface RunRecord {
  readonly archive: string
  readonly program: string
  readonly kind: ArchiveKind
  readonly session: string | null
  readonly start: string
  readonly end: string
  /** The moment of the run in milliseconds since the epoch; null when no line of it carried a readable moment. */
  readonly time: number | null
  readonly lines: number
  readonly levels: Readonly<Record<string, number>>
  readonly errors: number
  readonly warnings: number
  readonly categories: CategoryCounts
  readonly outcome: "SUCCESS" | "WARN" | "ERROR"
  readonly triage_status: TriageStatus
  readonly traces: readonly string[]
  /** The identity of the build that the run recorded in the end line of its archive (or `unknown`). */
  readonly build_id: string
  readonly build_status: BuildFreshness
}

/** One program of the summary. */
export interface ProgramSummary {
  readonly program: string
  readonly runs: number
  readonly lines: number
  readonly levels: Readonly<Record<string, number>>
  readonly errors: number
  readonly warnings: number
  readonly categories: CategoryCounts
  readonly freshness: FreshnessCounts
  readonly current_build_id: string | null
  readonly outcome: "SUCCESS" | "WARN" | "ERROR"
  readonly triage_status: TriageStatus
  readonly start: string
  readonly end: string
}

/** The result of the runs. */
export interface RunsResult {
  readonly command: "runs"
  readonly dir: string
  readonly since: string | null
  readonly program: string | null
  readonly count: number
  readonly total: number
  readonly runs: readonly RunRecord[]
  readonly uiLink?: ToolUiLink
}

/** The result of the lines of a session, of a trace and of the problems. */
export interface LinesResult {
  readonly command: "session" | "trace" | "problems"
  readonly dir: string
  readonly id: string | null
  readonly since: string | null
  readonly program: string | null
  readonly count: number
  readonly total: number
  readonly lines: readonly LineRecord[]
  /** Distinct sorted build identities recorded across archives of kept lines (`["unknown"]` when empty). */
  readonly build_ids: readonly string[]
  readonly categories?: CategoryCounts
  readonly freshness?: FreshnessCounts
  /** The lanes of the sibling tools; absent when the command line did not ask for them. */
  readonly lanes?: readonly LaneResult[]
  readonly uiLink?: ToolUiLink
}

/** The result of the summary. */
export interface SummaryResult {
  readonly command: "summary"
  readonly dir: string
  readonly since: string | null
  readonly program: string | null
  readonly count: number
  readonly total: number
  readonly programs: readonly ProgramSummary[]
  readonly totals: {
    readonly runs: number
    readonly lines: number
    readonly errors: number
    readonly warnings: number
    readonly categories: CategoryCounts
    readonly freshness: FreshnessCounts
    readonly levels: Readonly<Record<string, number>>
  }
  readonly uiLink?: ToolUiLink
}

/** The result of every command. */
export type QueryResult = RunsResult | LinesResult | SummaryResult | DiagnosticsExport
