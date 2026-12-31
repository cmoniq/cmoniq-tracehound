/**
 * The words of the command line of tracehound.
 *
 * The commands and the flags are the whole vocabulary of the tool: every level of the command
 * line prints them, and every word that is not one of them is refused by name (SRQ-HRN-093).
 */
import { AGENTIC_IDES } from "@cmoniq/cmoniq-ide-adapter"

/** The commands of tracehound, in the order they are printed. */
export const COMMANDS = [
  "runs",
  "session",
  "trace",
  "problems",
  "summary",
  "connections",
  "export-diagnostics",
  "map-layer",
  "init",
  "update",
  "doctor",
  "install-skill",
  "check-skill",
  "remove-skill",
  "uninstall",
  "telemetry",
  "feedback",
] as const

/** One command of tracehound. */
export type CommandName = (typeof COMMANDS)[number]

/** The commands that read one id, the session or the trace. */
export const COMMANDS_WITH_ID = ["session", "trace"] as const

/** The commands that read the archives of the machine. */
const COMMANDS_WITH_ARCHIVES = [
  "runs",
  "session",
  "trace",
  "problems",
  "summary",
  "export-diagnostics",
] as const

/** The flags every command accepts. */
export const COMMON_FLAGS = ["--json", "--help"] as const

/** The flags of the commands that read the archives. */
const ARCHIVE_FLAGS = ["--dir", "--since", "--program", "--limit"] as const

/**
 * The flags that only one command accepts.
 *
 * A flag that belongs to another command is refused by name at this command, the way an unknown
 * flag is: the level of the command line knows its own words and nothing else (SRQ-HRN-093).
 */
export const COMMAND_FLAGS: Readonly<Record<CommandName, readonly string[]>> = {
  runs: ["--hide-old-builds"],
  session: ["--siblings"],
  trace: ["--siblings"],
  problems: ["--category", "--hide-old-builds"],
  summary: ["--hide-old-builds"],
  connections: ["--since"],
  "export-diagnostics": ["--anonymized"],
  "map-layer": ["--dir", "--since", "--program"],
  init: ["--ide", "--yes", "--dry-run"],
  update: ["--ide", "--dry-run"],
  doctor: ["--dir", "--ide"],
  "install-skill": ["--ide", "--dry-run"],
  "check-skill": ["--ide"],
  "remove-skill": ["--ide", "--dry-run"],
  uninstall: ["--purge", "--dry-run"],
  telemetry: [],
  feedback: ["--rating", "--category", "--summary", "--origin", "--dry-run", "--send"],
}

/** Every flag of the tool, the common ones and the ones of the commands. */
export const FLAGS = [
  ...ARCHIVE_FLAGS,
  ...COMMON_FLAGS,
  "--category",
  "--hide-old-builds",
  "--siblings",
  "--anonymized",
  "--ide",
  "--yes",
  "--purge",
  "--dry-run",
  "--rating",
  "--summary",
  "--origin",
  "--send",
] as const

/** The flags of one command: the common ones and the ones that belong to it. */
export function flagsOf(command: CommandName): readonly string[] {
  const archives = (COMMANDS_WITH_ARCHIVES as readonly string[]).includes(command)
  return archives
    ? [...ARCHIVE_FLAGS, ...COMMON_FLAGS, ...COMMAND_FLAGS[command]]
    : [...COMMON_FLAGS, ...COMMAND_FLAGS[command]]
}

/** What every command answers, one line each. */
export const COMMAND_HELP: Readonly<Record<CommandName, string>> = {
  runs: "The runs of the archives, the newest first",
  session: "The lines of one session, in the order they happened",
  trace: "The lines of one trace, in the order they happened",
  problems: "The WARN and ERROR lines, the newest first",
  summary: "The counts per program and level",
  connections: "Compare connections recorded by cmon-logging with the shared interface map",
  "export-diagnostics": "The anonymized export of the archives: the counts, the timings and the hashed ids",
  "map-layer": "Emit the sanitized cmoniq-map Activity layer snapshot (runs and current vs older-build errors per part)",
  init: "Register tracehound in the Cmoniq tools registry and install its IDE skill",
  update: "Refresh tracehound registry metadata and installed IDE skills",
  doctor: "Verify archive directory readability, tools registry entry, and installed IDE skills",
  "install-skill": "Install the skills of the deck of tracehound into the skill folders of the IDEs",
  "check-skill": "Check the installed skills of tracehound against the deck of the tool",
  "remove-skill": "Remove the installed skills of tracehound from the skill folders of the IDEs",
  uninstall: "Remove the installed skills of tracehound and unregister it from the Cmoniq tools registry",
  telemetry: "Inspect, preview, enable, mute, disable, or rotate optional anonymous telemetry",
  feedback: "Preview (default) or send redacted voluntary product feedback",
}

/** The label of a flag in the usage, the way the reader writes it. */
const FLAG_LABELS: Readonly<Record<string, string>> = {
  "--dir": "--dir <path>",
  "--since": "--since <window>",
  "--program": "--program <name>",
  "--limit": "--limit <n>",
  "--hide-old-builds": "--hide-old-builds",
  "--siblings": "--siblings",
  "--anonymized": "--anonymized",
  "--ide": "--ide <ide>",
  "--yes": "--yes",
  "--purge": "--purge",
  "--dry-run": "--dry-run",
  "--rating": "--rating <1-5>",
  "--category": "--category <cat>",
  "--summary": "--summary <text>",
  "--origin": "--origin <kind>",
  "--send": "--send",
  "--json": "--json",
  "--help": "-h, --help",
}

/** What every flag does, one line each. */
const FLAG_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "--dir": "The folder with the archives (default: $CMON_LOG_DIR or ~/.local/state/cmon-logging)",
  "--since": "Only what happened since the window (an ISO timestamp or 30m, 24h, 7d)",
  "--program": "Only the runs or the lines of that program",
  "--limit": "The most entries in the result (default: 50)",
  "--hide-old-builds": "Exclude entries from superseded older builds (keeps current and unknown)",
  "--siblings": "Add the lanes of the sibling tools that are installed (session and trace)",
  "--anonymized": "The export carries no code, no path, no prompt and no secret",
  "--ide": `The IDE the skill is written into (${AGENTIC_IDES.join(", ")})`,
  "--yes": "Apply changes during init instead of previewing",
  "--purge": "Purge the tool-owned configuration on uninstall; tracehound keeps none of its own, so the shared archives stay untouched",
  "--dry-run": "Write nothing and say what would happen",
  "--rating": "Optional 1-5 satisfaction rating for feedback",
  "--category": "Only problem lines in category (failure, refusal, chatter) for problems; or feedback category for feedback",
  "--summary": "Short feedback summary (auto-redacted before preview or send)",
  "--origin": "Feedback origin (human or agent_assisted)",
  "--send": "Send feedback instead of previewing dry-run output",
  "--json": "The result as JSON on stdout",
  "--help": "The usage of the command",
}

/**
 * What the value of a flag is, for the refusals that ask for one.
 *
 * The refusal of a flag that got no value names the form its value takes, so that the reader
 * does not have to look the flag up to find out what to write behind it.
 */
const FLAG_VALUES: Readonly<Record<string, string>> = {
  "--dir": "a path to the folder with the archives",
  "--since": "an ISO timestamp (2026-12-12T00:00:00Z) or a window (30m, 24h, 7d)",
  "--program": "the name of a program",
  "--limit": "a number of entries above zero",
  "--ide": "the name of an IDE (opencode, claude-code, antigravity, codex)",
  "--rating": "an integer from 1 to 5",
  "--category": "failure, refusal, or chatter",
  "--summary": "a short summary string",
  "--origin": "human or agent_assisted",
}

/** The label of a flag, the way the reader writes it: "--dir <path>". */
export function flagLabel(flag: string): string {
  return FLAG_LABELS[flag] ?? flag
}

/** What the value of a flag is; undefined when the flag takes no value. */
export function acceptedValueOf(flag: string, command?: CommandName): string | undefined {
  if (flag === "--category" && command === "feedback") return "a feedback category name"
  if (flag === "--since" && command === "map-layer") {
    return "an ISO timestamp (2026-12-12T00:00:00Z), a window (30m, 24h, 7d), or all"
  }
  return FLAG_VALUES[flag]
}

/** The help of the flags of a level, one line each, the texts lined up. */
export function flagHelp(flags: readonly string[], command?: CommandName): string[] {
  return flags.map((flag) => {
    const label = flagLabel(flag)
    const description =
      flag === "--category" && command === "problems"
        ? "Only problem lines in that category (failure, refusal, chatter)"
        : flag === "--category" && command === "feedback"
          ? "Feedback category (praise, false_refusal, deadlock, install_stall, cli_error, docs_gap, feature_request, uninstall, other)"
          : flag === "--since" && command === "map-layer"
            ? "Only what happened since the window (default: 24h; an ISO timestamp, 30m, 24h, 7d, or all)"
            : (FLAG_DESCRIPTIONS[flag] ?? "")
    return `  ${label.padEnd(18)}${description}`
  })
}

const EXIT_CODES = [
  "Exit codes:",
  "  0  the result is on stdout",
  "  1  the command could not do what it was asked",
  "  2  the command line was used wrongly",
].join("\n")

/** The usage of the tool, printed when the command line asks for it. */
export function rootUsage(
  extraCommands?: readonly { readonly name: string; readonly summary: string }[],
): string {
  const commands = COMMANDS.map((name) => `  ${name.padEnd(20)}${COMMAND_HELP[name]}`).join("\n")
  const proSection =
    extraCommands && extraCommands.length > 0
      ? [
          "",
          "Pro commands:",
          ...extraCommands.map((entry) => `  ${entry.name.padEnd(20)}${entry.summary}`),
        ]
      : []
  return [
    "Usage: tracehound <command> [options]",
    "       tracehound --version | -V",
    "",
    "Commands:",
    commands,
    ...proSection,
    "",
    "Options:",
    ...flagHelp(FLAGS),
    "",
    EXIT_CODES,
  ].join("\n")
}

/** The usage of one command, printed when that command asks for it. */
export function commandUsage(command: CommandName): string {
  const id = COMMANDS_WITH_ID.includes(command as (typeof COMMANDS_WITH_ID)[number]) ? " <id>" : ""
  return [
    `Usage: tracehound ${command}${id} [options]`,
    "",
    COMMAND_HELP[command],
    "",
    "Options:",
    ...flagHelp(flagsOf(command), command),
    "",
    EXIT_CODES,
  ].join("\n")
}
