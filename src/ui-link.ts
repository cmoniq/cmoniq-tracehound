import { buildToolUiLink, type ToolUiLink } from "@cmoniq/cmoniq-config"
import type { QueryResult } from "./query-types.js"

const TRACEHOUND_PRO_TOOL_KEY = "tracehound-pro"

/**
 * Build a direct loopback IDE-pane `uiLink` pointing to tracehound Pro for triage/timeline CLI
 * JSON results, or `undefined` for zero-PII anonymized exports or when `tracehound-pro` is not
 * registered in `cmoniq-tools.json`.
 */
export function buildTracehoundUiLink(
  result: QueryResult,
  env: NodeJS.ProcessEnv = process.env,
): ToolUiLink | undefined {
  if (result.command === "export-diagnostics") return undefined
  if ((result.command === "session" || result.command === "trace") && result.id) {
    return buildToolUiLink(
      TRACEHOUND_PRO_TOOL_KEY,
      {
        hash: { view: "timeline", by: result.command, id: result.id },
        label: `Inspect ${result.command} ${result.id} in tracehound Pro`,
        moment: "trace-timeline",
      },
      { env, embed: "pane" },
    )
  }
  return buildToolUiLink(
    TRACEHOUND_PRO_TOOL_KEY,
    {
      label: "Open tracehound Pro Triage",
      moment: "trace-triage",
    },
    { env, embed: "pane" },
  )
}
