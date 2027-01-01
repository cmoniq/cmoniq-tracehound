/**
 * The failure of `session` and `trace` for an id that no line of the archives carries (SRQ-TRH-003).
 */
import { existsSync } from "node:fs"
import type { TracehoundOptions } from "./options.js"
import type { QueryResult } from "./query-types.js"

/** No line of the archives matches the id, so there is no session or trace to show. */
function unknownIdRefusal(
  command: "session" | "trace",
  id: string,
  filters: { readonly since?: string; readonly program?: string },
): string {
  const active = [
    ...(filters.since === undefined ? [] : [`--since ${filters.since}`]),
    ...(filters.program === undefined ? [] : [`--program ${filters.program}`]),
  ]
  return [
    `ERROR: no line of the archives matches the ${command} "${id}".`,
    `Active filters: ${active.length === 0 ? "none" : active.join(", ")}.`,
    command === "session"
      ? "A part of an id matches nothing: give the whole id, with or without the part before its `:`."
      : "A part of an id matches nothing: give the whole id.",
    "Run: tracehound problems --json",
  ].join("\n")
}

/**
 * The message for a session or trace without a line, or `undefined` when the result stands.
 *
 * With `--siblings` the lanes may still know the id, and a machine without an archive folder has
 * nothing to look up: both keep their empty result.
 */
export function refuseUnknownId(
  result: QueryResult,
  id: string,
  root: string,
  options: TracehoundOptions,
): string | undefined {
  if (result.command !== "session" && result.command !== "trace") return undefined
  if (result.total > 0 || options.siblings || !existsSync(root)) return undefined
  return unknownIdRefusal(result.command, id, options)
}
