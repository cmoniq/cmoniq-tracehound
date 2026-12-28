/**
 * The parser of the command line of tracehound.
 *
 * Every word of the command line is either a command, a flag, a value or an id - nothing is
 * dropped silently, and a word the tool does not know is refused by name (SRQ-HRN-093).
 */
import { isProblemCategory, type ProblemCategory } from "./classify.js"
import {
  badCategoryRefusal,
  badLimitRefusal,
  leadingFlagRefusal,
  missingIdRefusal,
  missingValueRefusal,
  noCommandRefusal,
  tooManyIdsRefusal,
  unexpectedIdRefusal,
  unexpectedValueRefusal,
  unknownCommandRefusal,
  unknownFlagRefusal,
} from "./refusals.js"
import { COMMANDS, COMMANDS_WITH_ID, flagsOf, type CommandName } from "./usage.js"

/** The most entries in a result when the command line names no limit. */
export const DEFAULT_LIMIT = 50

/** The options every command accepts. */
export interface TracehoundOptions {
  readonly dir?: string
  readonly since?: string
  readonly program?: string
  readonly category?: ProblemCategory
  readonly hideOldBuilds: boolean
  readonly limit: number
  readonly json: boolean
  /** The lanes of the sibling tools are added to the result of the session and of the trace. */
  readonly siblings: boolean
  /** The export carries no code, no path, no prompt and no secret. */
  readonly anonymized: boolean
  /** The IDE the skill is written into; without one every IDE of the machine. */
  readonly ide?: string
  /** Apply changes during `init`. */
  readonly yes: boolean
  /** Purge tool-owned configuration during `uninstall`. */
  readonly purge: boolean
  /** Nothing is written; the report still says what would happen. */
  readonly dryRun: boolean
}

/** The command line, read. */
export type ParsedCommandLine =
  | { readonly kind: "help"; readonly command: CommandName | null }
  | { readonly kind: "version" }
  | {
      readonly kind: "command"
      readonly command: CommandName
      readonly id?: string
      readonly rawArgs?: readonly string[]
      readonly options: TracehoundOptions
    }
  | { readonly kind: "refusal"; readonly message: string }

function isCommand(word: string): word is CommandName {
  return (COMMANDS as readonly string[]).includes(word)
}

function wantsId(command: CommandName): boolean {
  return (COMMANDS_WITH_ID as readonly string[]).includes(command)
}

/** The value that follows a flag, when there is one. */
function valueAfter(words: readonly string[], index: number): string | undefined {
  const next = words[index + 1]
  if (next === undefined || next.startsWith("-")) return undefined
  return next
}

/** The flags that take no value. */
const BOOLEAN_FLAGS = [
  "--json",
  "--hide-old-builds",
  "--siblings",
  "--anonymized",
  "--yes",
  "--purge",
  "--dry-run",
  "--send",
  "--help",
] as const

const TELEMETRY_SUBCOMMANDS = new Set(["status", "preview", "enable", "mute", "disable", "reset-id"])

/** Reads the command line of tracehound. */
export function parseCommandLine(argv: readonly string[]): ParsedCommandLine {
  if (argv.length === 0) return { kind: "refusal", message: noCommandRefusal() }

  const first = argv[0]
  if (first === "--help" || first === "-h") return { kind: "help", command: null }
  if (first === "--version" || first === "-V") {
    if (argv.length > 1) {
      return {
        kind: "refusal",
        message: `REFUSED: "${first}" does not accept extra arguments ("${argv[1]}").\nRun: tracehound --version`,
      }
    }
    return { kind: "version" }
  }
  // The command line of tracehound starts with a command: a flag belongs behind it.
  if (first.startsWith("-")) return { kind: "refusal", message: leadingFlagRefusal(first) }
  if (!isCommand(first)) return { kind: "refusal", message: unknownCommandRefusal(first) }

  const command = first
  const words = argv.slice(1)
  const known = flagsOf(command)
  let dir: string | undefined
  let since: string | undefined
  let program: string | undefined
  let category: ProblemCategory | undefined
  let hideOldBuilds = false
  let limit = DEFAULT_LIMIT
  let json = false
  let siblings = false
  let anonymized = false
  let ide: string | undefined
  let yes = false
  let purge = false
  let dryRun = false
  const ids: string[] = []

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word === "--help" || word === "-h") return { kind: "help", command }
    // Every word that begins with a dash is a flag, and a flag the level does not know is
    // refused by name - it never becomes the id of the command.
    if (!word.startsWith("-")) {
      ids.push(word)
      continue
    }

    const separator = word.indexOf("=")
    const raw = separator === -1 ? word : word.slice(0, separator)
    // The short form of the help is the long one: the level knows one word for it.
    const flag = raw === "-h" ? "--help" : raw
    const inline = separator === -1 ? undefined : word.slice(separator + 1)

    // A flag of another command is refused like an unknown flag: the command knows its own words.
    if (!known.includes(flag)) {
      return { kind: "refusal", message: unknownFlagRefusal(flag, command) }
    }

    if ((BOOLEAN_FLAGS as readonly string[]).includes(flag)) {
      if (inline !== undefined) {
        return { kind: "refusal", message: unexpectedValueRefusal(flag, command, inline) }
      }
      if (flag === "--json") json = true
      else if (flag === "--hide-old-builds") hideOldBuilds = true
      else if (flag === "--siblings") siblings = true
      else if (flag === "--anonymized") anonymized = true
      else if (flag === "--yes") yes = true
      else if (flag === "--purge") purge = true
      else if (flag === "--dry-run") dryRun = true
      continue
    }

    let value = inline
    if (value === undefined) {
      value = valueAfter(words, index)
      if (value === undefined) return { kind: "refusal", message: missingValueRefusal(flag, command) }
      index += 1
    }
    if (value.trim() === "") return { kind: "refusal", message: missingValueRefusal(flag, command) }

    if (flag === "--dir") dir = value
    else if (flag === "--since") since = value
    else if (flag === "--program") program = value
    else if (flag === "--ide") ide = value
    else if (flag === "--category" && command === "problems") {
      const normalized = value.trim().toLowerCase()
      if (!isProblemCategory(normalized)) {
        return { kind: "refusal", message: badCategoryRefusal(value) }
      }
      category = normalized
    } else if (flag === "--rating" || flag === "--category" || flag === "--summary" || flag === "--origin") {
      // Validated and parsed by runFeedbackCliCommand in telemetry.ts.
      continue
    } else {
      const parsed = Number.parseInt(value.trim(), 10)
      if (!Number.isInteger(parsed) || parsed <= 0 || String(parsed) !== value.trim()) {
        return { kind: "refusal", message: badLimitRefusal(value) }
      }
      limit = parsed
    }
  }

  const options: TracehoundOptions = {
    ...(dir === undefined ? {} : { dir }),
    ...(since === undefined ? {} : { since }),
    ...(program === undefined ? {} : { program }),
    ...(category === undefined ? {} : { category }),
    ...(ide === undefined ? {} : { ide }),
    hideOldBuilds,
    limit,
    json,
    siblings,
    anonymized,
    yes,
    purge,
    dryRun,
  }

  if (command === "telemetry") {
    if (ids.length > 1) return { kind: "refusal", message: unexpectedIdRefusal(command, ids[1]) }
    if (ids.length === 1 && !TELEMETRY_SUBCOMMANDS.has(ids[0])) {
      return { kind: "refusal", message: unexpectedIdRefusal(command, ids[0]) }
    }
    return { kind: "command", command, rawArgs: words, options }
  }
  if (command === "feedback") {
    if (ids.length > 0) return { kind: "refusal", message: unexpectedIdRefusal(command, ids[0]) }
    return { kind: "command", command, rawArgs: words, options }
  }

  if (!wantsId(command)) {
    if (ids.length > 0) return { kind: "refusal", message: unexpectedIdRefusal(command, ids[0]) }
    return { kind: "command", command, options }
  }

  if (ids.length === 0) return { kind: "refusal", message: missingIdRefusal(command) }
  if (ids.length > 1) return { kind: "refusal", message: tooManyIdsRefusal(command, ids) }
  if (ids[0].trim() === "") return { kind: "refusal", message: missingIdRefusal(command) }

  return { kind: "command", command, id: ids[0], options }
}
