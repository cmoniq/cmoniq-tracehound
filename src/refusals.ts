/**
 * The refusals of the command line of tracehound.
 *
 * Every message names the word that was refused and the way out, and the exit code that goes
 * with the verdict: a command line used wrongly ends with 2 (SRQ-HRN-093).
 */

/** The words the reader may use at the level of a command. */
import { AGENTIC_IDES } from "@cmoniq/cmoniq-ide-adapter"
import { PROBLEM_CATEGORIES } from "./classify.js"
import { DEFAULT_TRACEHOUND_EXTENSION, type ProCommandName } from "./extension.js"
import { acceptedValueOf, COMMANDS, flagLabel, flagsOf, type CommandName } from "./usage.js"

/** The rule the refusals of the command line enforce. */
const RULE = "Rule: SRQ-HRN-093 (the usage and the refusal of an unknown word)."

/** The command was not one of the commands of the tool. */
export function unknownCommandRefusal(word: string): string {
  return [
    `REFUSED: tracehound does not know the command "${word}".`,
    `Valid commands: ${COMMANDS.join(", ")}.`,
    "Run: tracehound --help",
    RULE,
  ].join("\n")
}

/** The command line holds no command at all. */
export function noCommandRefusal(): string {
  return [
    "REFUSED: the command line of tracehound holds no command.",
    `Valid commands: ${COMMANDS.join(", ")}.`,
    "Run: tracehound --help",
    RULE,
  ].join("\n")
}

/**
 * The flag is not one of the flags of the level.
 *
 * The level names its own flags: a flag of another command is unknown here.
 */
export function unknownFlagRefusal(word: string, command: CommandName): string {
  const level = `tracehound ${command}`
  const valid = flagsOf(command)
  return [
    `REFUSED: ${level} does not know the flag "${word}".`,
    `Valid flags: ${valid.join(", ")}.`,
    `Run: ${level} --help`,
    RULE,
  ].join("\n")
}

/**
 * The first word of the command line is a flag.
 *
 * The command line of tracehound starts with a command: a flag belongs behind it. The refusal
 * says so, and it does not list the flag as one of the valid flags of the tool.
 */
export function leadingFlagRefusal(word: string): string {
  return [
    `REFUSED: the command line of tracehound starts with a command, but got the flag "${word}".`,
    "The flags of tracehound come after the command.",
    "Run: tracehound runs --json",
    RULE,
  ].join("\n")
}

/** The export was asked for without the flag that makes it anonymized. */
export function missingAnonymizedRefusal(): string {
  return [
    "REFUSED: the command export-diagnostics of tracehound needs the flag --anonymized.",
    "The export carries the counts, the timings and the hashed ids only; there is no other export.",
    "Run: tracehound export-diagnostics --anonymized --json",
    RULE,
  ].join("\n")
}

/**
 * The flag needs a value and got none.
 *
 * The refusal names the form the value takes, so that the reader knows what to write behind
 * the flag without looking it up.
 */
export function missingValueRefusal(flag: string, command: CommandName): string {
  const accepted = acceptedValueOf(flag, command)
  return [
    `REFUSED: the flag ${flag} of tracehound ${command} needs a value.`,
    ...(accepted === undefined ? [] : [`Accepted: ${accepted}.`]),
    `Run: tracehound ${command} ${flagLabel(flag)}`,
    RULE,
  ].join("\n")
}

/** The flag takes no value and got one. */
export function unexpectedValueRefusal(flag: string, command: CommandName, value: string): string {
  return [
    `REFUSED: the flag ${flag} of tracehound ${command} takes no value, but got "${value}".`,
    `Run: tracehound ${command} ${flag}`,
    RULE,
  ].join("\n")
}

/** The command reads one id and got none. */
export function missingIdRefusal(command: CommandName): string {
  return [
    `REFUSED: the command ${command} of tracehound needs the id of the ${command}.`,
    `Run: tracehound ${command} <id> --json`,
    RULE,
  ].join("\n")
}

/** The command reads one id and got more than one. */
export function tooManyIdsRefusal(command: CommandName, ids: readonly string[]): string {
  return [
    `REFUSED: the command ${command} of tracehound takes one id, but got ${ids.length}: ${ids.map((id) => `"${id}"`).join(" ")}.`,
    `Run: tracehound ${command} <id> --json`,
    RULE,
  ].join("\n")
}

/** The command takes no id and got one. */
export function unexpectedIdRefusal(command: CommandName, word: string): string {
  return [
    `REFUSED: the command ${command} of tracehound takes no id, but got "${word}".`,
    `Run: tracehound ${command} --json`,
    RULE,
  ].join("\n")
}

/** The value of --limit is not a number. */
export function badLimitRefusal(value: string): string {
  return [
    `REFUSED: the value "${value}" of --limit is not a number of entries.`,
    "Accepted: a number of entries above zero.",
    "Run: tracehound runs --limit 20",
    RULE,
  ].join("\n")
}

/** The value of --category on `problems` is not a valid problem category. */
export function badCategoryRefusal(value: string): string {
  return [
    `REFUSED: the value "${value}" of --category is not a valid problem category.`,
    `Accepted: ${PROBLEM_CATEGORIES.join(", ")}.`,
    "Run: tracehound problems --category failure --json",
    RULE,
  ].join("\n")
}

/** The value of --since is neither a timestamp nor a window. */
export function badSinceRefusal(value: string): string {
  return [
    `REFUSED: the value "${value}" of --since is neither a timestamp nor a window.`,
    "Accepted: an ISO timestamp (2026-12-12T00:00:00Z) or a window (30m, 24h, 7d).",
    "Run: tracehound runs --since 24h",
    RULE,
  ].join("\n")
}

/** The folder with the archives does not exist. */
export function missingDirRefusal(dir: string): string {
  return [
    `REFUSED: the folder with the archives does not exist: ${dir}`,
    "Nothing was ever written there, so there is nothing to read.",
    "Run: tracehound runs --dir <path> --json",
    RULE,
  ].join("\n")
}

/** A folder of the archives could not be read, so its archives are missing from the answer. */
export function unreadableDirRefusal(folders: readonly string[]): string {
  return [
    `ERROR: ${folders.length === 1 ? "a folder" : "folders"} of the archives could not be read: ${folders.join(", ")}.`,
    "The archives in them are missing from the answer, so the answer would be a lie.",
    "To get an answer that is whole:",
    "  1. Give the folder read permission:  chmod u+r <path>",
    "  2. Or name another folder:  tracehound runs --dir <path> --json",
  ].join("\n")
}

/** Raised when `@cmoniq/cmoniq-redactor` fails so the CLI refuses without writing an unredacted export. */
export class RedactorFailure extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = "RedactorFailure"
  }
}

/**
 * The redactor of the family failed, so the export was not written.
 *
 * The redactor is the second gate of the export: a gate that fails leaves the export unwritten,
 * because an export that was not redacted may hold what the allowlist let through.
 */
export function redactorFailureRefusal(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)
  return [
    "ERROR: the export of tracehound was not written because the redactor of the family failed.",
    `Cause: ${message}`,
    "No export was written, no archive file was changed, and no network call was made.",
    "To get an export that is redacted:",
    "  1. Give the rule file of the family read permission.",
    "  2. Or run the export again:  tracehound export-diagnostics --anonymized --json",
  ].join("\n")
}

/** The IDE the flag names is not one of the IDEs the skills go into. */
export function unknownIdeRefusal(value: string): string {
  return [
    `REFUSED: the value "${value}" of --ide is not one of the IDEs of tracehound.`,
    `Accepted: ${AGENTIC_IDES.join(", ")}.`,
    "Run: tracehound install-skill --ide opencode --json",
    RULE,
  ].join("\n")
}

/** A Pro command was invoked while no Pro extension is installed or extension loading is disabled. */
export function missingProExtensionRefusal(command: ProCommandName, specifier: string | null): string {
  const disabled = specifier === null
  return [
    `REFUSED: tracehound ${command} requires the optional Pro extension (${DEFAULT_TRACEHOUND_EXTENSION}), which is ${disabled ? "disabled via TRACEHOUND_EXTENSION=\"\"" : `not installed (${specifier})`}.`,
    disabled
      ? "The way out: unset TRACEHOUND_EXTENSION (or point it at an installed tracehound-pro module) and run the command again."
      : `The way out: install ${DEFAULT_TRACEHOUND_EXTENSION} (or set TRACEHOUND_EXTENSION=<module-or-path>) and run the command again.`,
    "Rule: SRQ-TRH-009 (Pro extension seam).",
  ].join("\n")
}

/** A Pro command was invoked while the configured Pro extension failed to load or validate. */
export function brokenProExtensionRefusal(command: ProCommandName, specifier: string, reason: string): string {
  return [
    `ERROR: tracehound ${command} could not run because Pro extension "${specifier}" failed to load.`,
    `Cause: ${reason}`,
    "The way out: fix or reinstall the extension, or unset TRACEHOUND_EXTENSION (use TRACEHOUND_EXTENSION=\"\" to run Free Core only).",
    "Rule: SRQ-TRH-009 (Pro extension seam).",
  ].join("\n")
}
