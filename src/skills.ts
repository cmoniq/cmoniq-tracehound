/**
 * The skills of tracehound: the deck of the tool, compiled and installed through the rizzler.
 *
 * The deck in `rizzdeck/` is the one source of the skill `use-tracehound`. The rizzler owns the
 * delivery: it compiles the deck, writes the skill files into the skill folder of every IDE that
 * rizzstructions does not serve, keeps the record of the files it wrote, and leaves the skill
 * folders of the IDEs that rizzstructions serves to rizzstructions.
 *
 * tracehound keeps what only it knows: the folder of its deck and the skills the deck holds.
 */
import { existsSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { cmoniqToolsPath, removeCmoniqToolEntry, type CmoniqPushFunction } from "@cmoniq/cmoniq-config"
import { detectInstalledIdes, skillAreaDir, type AgenticIde } from "@cmoniq/cmoniq-ide-adapter"
import {
  checkToolSkills,
  installToolSkills,
  loadRizzdeck,
  pushRizzplay,
  removeToolSkills,
  validateRizzdeck,
  type PushRizzplayOptions,
  type PushRizzplayReport,
  type Rizzdeck,
  type RizzplayDrift,
  type SkillCheckReport,
  type SkillInstallReport,
  type SkillRemoveReport,
  type SkillTarget,
} from "@cmoniq/cmoniq-rizzler"
import { clearTracehoundInstallIdIfLastPurged } from "./telemetry.js"

/** The name of the tool in the registry of the tools of the machine. */
const TOOL_NAME = "tracehound"

/** The name of the folder that holds the deck of a tool. */
const DECK_FOLDER_NAME = "rizzdeck"

/** The name of the file that holds the deck of a tool. */
const DECK_FILE_NAME = "rizzdeck.json"

/** The folder of the deck of the tool, when the package holds one. */
export function deckFolder(start: string = dirname(fileURLToPath(import.meta.url))): string | undefined {
  let folder = start
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = join(folder, DECK_FOLDER_NAME)
    if (existsSync(join(candidate, DECK_FILE_NAME))) return candidate
    const parent = dirname(folder)
    if (parent === folder) return undefined
    folder = parent
  }
  return undefined
}

/**
 * The deck of tracehound, read and checked.
 *
 * A deck that does not hold together is refused by the validation of the rizzler, so a broken
 * deck never reaches the skill folders of the machine.
 */
export function tracehoundDeck(folder?: string): Rizzdeck {
  const path = folder ?? deckFolder()
  if (path === undefined) {
    throw new Error(
      [
        "ERROR: the deck of tracehound is not there.",
        `  The folder ${DECK_FOLDER_NAME} with the file ${DECK_FILE_NAME} belongs to the package of the tool.`,
      ].join("\n"),
    )
  }
  const deck = loadRizzdeck(path)
  validateRizzdeck(deck)
  return deck
}

/**
 * The skill folders the skills are written into.
 *
 * Without an IDE the folders of every IDE that is installed on the machine are the targets; with
 * one IDE only its folder is.
 */
export function skillTargets(ide: AgenticIde | undefined, env: NodeJS.ProcessEnv = process.env): SkillTarget[] {
  const ides = ide === undefined ? detectInstalledIdes(env) : [ide]
  return ides.map((id) => ({ id, dir: skillAreaDir(id, env) }))
}

/** What a caller asks for when it installs, checks or removes the skills. */
export interface SkillCommandInput {
  /** The IDE the command works on; without one every IDE of the machine. */
  readonly ide?: AgenticIde
  /** Write nothing; the report still says what would happen. */
  readonly dryRun?: boolean
  /** The environment of the machine. */
  readonly env?: NodeJS.ProcessEnv
  /** The folder of the deck; without one the deck of the package. */
  readonly deckFolder?: string
}

/** The IDEs a command works on. */
function idesOf(ide: AgenticIde | undefined, env: NodeJS.ProcessEnv): AgenticIde[] {
  return ide === undefined ? detectInstalledIdes(env) : [ide]
}

/** Resolve the pushFunction record for `tools.tracehound` in `cmoniq-tools.json` (SRQ-TRH-007). */
export function tracehoundPushFunction(folder: string): CmoniqPushFunction {
  return { entry: resolve(folder, "../dist/src/skills.js"), push: "pushTracehoundRizzplay" }
}

/** Rizzplay push function invoked by rizzstructions to refresh tracehound's compiled rizzplay (SRQ-TRH-007). */
export function pushTracehoundRizzplay(options: PushRizzplayOptions = {}): PushRizzplayReport {
  const folder = deckFolder()
  return pushRizzplay({
    tool: TOOL_NAME,
    ...(folder === undefined ? {} : { deckFolder: folder }),
    env: options.env ?? process.env,
    dryRun: options.dryRun,
    base: options.base,
  })
}

/** What an installation of tracehound's skills did, including rizzplay-store writes. */
export interface TracehoundSkillInstallReport extends SkillInstallReport {
  /** The compiled rizzplay files written or tracked in the rizzplay store. */
  readonly rizzplays: readonly string[]
}

/** What a check of tracehound's installed skills found, including rizzplay-store and leftover drift. */
export interface TracehoundSkillCheckReport extends SkillCheckReport {
  /** Skill files of tracehound still sitting in an IDE that rizzstructions serves. */
  readonly leftOver: readonly string[]
  /** Missing or outdated tracehound rizzplay files in the rizzplay store. */
  readonly rizzplays: readonly RizzplayDrift[]
  /** Recorded native skill paths in the registry that are missing on disk. */
  readonly recordedMissing: readonly string[]
}

/**
 * Install the skills of tracehound into the skill folders of the machine.
 *
 * The rizzler installs the skills of the tool: it writes the skill files into the IDEs that
 * rizzstructions does not serve, writes the rizzplay of the tool into the store of the machine
 * where rizzstructions does serve them, and records in the registry of the tools what it wrote.
 */
export function installTracehoundSkills(input: SkillCommandInput = {}): TracehoundSkillInstallReport {
  const env = input.env ?? process.env
  const folder = input.deckFolder ?? deckFolder()
  const deck = tracehoundDeck(folder)
  const report = installToolSkills({
    tool: TOOL_NAME,
    deck,
    ...(folder === undefined ? {} : { deckFolder: folder, pushFunction: tracehoundPushFunction(folder) }),
    ides: idesOf(input.ide, env),
    env,
    ...(input.dryRun === true ? { dryRun: true } : {}),
  })
  return {
    skills: deck.skills.map((skill) => skill.id),
    written: report.written,
    unchanged: report.unchanged,
    kept: report.kept,
    removed: report.removed,
    rizzplays: report.rizzplays,
  }
}

/**
 * Check the installed skills of tracehound against the deck of the tool.
 *
 * The check asks the machine what it holds: the skill file the deck gives and the folder lacks,
 * the skill file whose text differs and the skill file of a skill the deck no longer gives. An IDE
 * that rizzstructions serves holds no skill file of tracehound, and the check verifies both that
 * the IDE skill folder stays clean and that the rizzplay store holds the current tracehound rizzplay.
 */
export function checkTracehoundSkills(input: SkillCommandInput = {}): TracehoundSkillCheckReport {
  const env = input.env ?? process.env
  const folder = input.deckFolder ?? deckFolder()
  const deck = tracehoundDeck(folder)
  const report = checkToolSkills({
    tool: TOOL_NAME,
    deck,
    ...(folder === undefined ? {} : { deckFolder: folder }),
    ides: idesOf(input.ide, env),
    env,
  })
  return {
    upToDate: report.upToDate,
    skills: deck.skills.map((skill) => skill.id),
    missing: report.missing,
    outdated: report.outdated,
    stale: report.stale,
    leftOver: report.leftOver,
    rizzplays: report.rizzplays,
    recordedMissing: report.recordedMissing,
  }
}

/**
 * Remove the installed skills of tracehound from the skill folders of the machine.
 *
 * The rizzler removes what it wrote: the skill files of the tool and the rizzplay of the tool, and
 * the record of the tool in the registry of the tools.
 */
export function removeTracehoundSkills(input: SkillCommandInput = {}): SkillRemoveReport {
  const env = input.env ?? process.env
  const deck = tracehoundDeck(input.deckFolder)
  const report = removeToolSkills({
    tool: TOOL_NAME,
    env,
    ...(input.dryRun === true ? { dryRun: true } : {}),
  })
  return {
    skills: deck.skills.map((skill) => skill.id),
    removed: report.removed,
    absent: report.absent,
  }
}

/** The report of an installation, as the reader reads it. */
export function renderSkillInstall(
  report: SkillInstallReport & { readonly rizzplays?: readonly string[] },
): string {
  const rizzplays = report.rizzplays ?? []
  return [
    `the skills of tracehound: ${report.written.length} written, ${report.unchanged.length} in step, ${report.removed.length} removed${rizzplays.length > 0 ? `, ${rizzplays.length} rizzplay(s)` : ""}.`,
    ...report.written.map((path) => `  written: ${path}`),
    ...rizzplays.map((path) => `  rizzplay: ${path}`),
    ...report.removed.map((path) => `  removed: ${path}`),
  ].join("\n")
}

/** The report of a check, as the reader reads it. */
export function renderSkillCheck(
  report: SkillCheckReport & {
    readonly leftOver?: readonly string[]
    readonly rizzplays?: readonly RizzplayDrift[]
    readonly recordedMissing?: readonly string[]
  },
): string {
  if (report.upToDate) return "the skills of tracehound are in step with the skill folders of the machine."
  return [
    "the skills of tracehound and the skill folders of the machine differ:",
    ...report.missing.map((path) => `  missing: ${path}`),
    ...report.outdated.map((path) => `  outdated: ${path}`),
    ...report.stale.map((path) => `  stale: ${path}`),
    ...(report.leftOver ?? []).map((path) => `  leftover: ${path}`),
    ...(report.rizzplays ?? []).map((drift) => `  rizzplay ${drift.state}: ${drift.path}`),
    ...(report.recordedMissing ?? []).map((path) => `  recorded missing: ${path}`),
  ].join("\n")
}

/** The report of a removal, as the reader reads it. */
export function renderSkillRemove(report: SkillRemoveReport): string {
  return [
    `the skills of tracehound: ${report.removed.length} removed, ${report.absent.length} were not there.`,
    ...report.removed.map((path) => `  removed: ${path}`),
  ].join("\n")
}

/** What `tracehound uninstall` removed from the machine. */
export interface TracehoundUninstallReport {
  readonly ok: true
  readonly tool: typeof TOOL_NAME
  readonly skills: readonly string[]
  readonly removed: readonly string[]
  readonly absent: readonly string[]
  readonly registryPath: string
  readonly registryRemoved: boolean
  readonly dryRun: boolean
  /** True when the command line asked for the tool-owned configuration to be purged. */
  readonly purgeRequested: boolean
  /**
   * The tool-owned configuration that `--purge` removed.
   *
   * tracehound keeps no configuration of its own: it reads the archives of cmon-logging and the
   * registry of the tools, and both belong to other tools. The list is therefore empty, and the
   * report says so instead of leaving the reader to guess what the flag purged.
   */
  readonly purged: readonly string[]
}

/** What a caller asks for when it uninstalls tracehound. */
export interface TracehoundUninstallInput extends SkillCommandInput {
  /** Purge the tool-owned configuration of tracehound; tracehound keeps none of its own. */
  readonly purge?: boolean
}

/**
 * Remove tracehound's installed skills and unregister `tools.tracehound` from `cmoniq-tools.json`.
 *
 * Every other tool in the registry, every developer-authored skill, and all `cmon-logging`
 * archives stay untouched.
 */
export function uninstallTracehound(input: TracehoundUninstallInput = {}): TracehoundUninstallReport {
  const env = input.env ?? process.env
  const dryRun = input.dryRun === true
  const registryPath = cmoniqToolsPath(env)
  const skillReport = removeTracehoundSkills(input)
  const registryRemoved = dryRun ? false : removeCmoniqToolEntry(registryPath, TOOL_NAME)
  if (!dryRun && input.purge === true) {
    clearTracehoundInstallIdIfLastPurged(env)
  }
  return {
    ok: true,
    tool: TOOL_NAME,
    skills: skillReport.skills,
    removed: skillReport.removed,
    absent: skillReport.absent,
    registryPath,
    registryRemoved,
    dryRun,
    purgeRequested: input.purge === true,
    // tracehound is stateless: it owns no configuration file, so a purge has nothing to remove.
    purged: [],
  }
}

/** Render a human-readable summary of `tracehound uninstall`. */
export function renderUninstall(report: TracehoundUninstallReport): string {
  const lines = [
    report.dryRun
      ? `dry run: tracehound would remove ${report.removed.length} skill file(s) (${report.absent.length} not present).`
      : `tracehound was uninstalled from the machine: ${report.removed.length} skill file(s) removed, ${report.absent.length} were not there.`,
    ...report.removed.map((path) => `  ${report.dryRun ? "would remove" : "removed"}: ${path}`),
    report.dryRun
      ? `  registry: dry run left ${report.registryPath} unchanged`
      : report.registryRemoved
        ? `  registry: removed tracehound from ${report.registryPath}`
        : `  registry: tracehound was not registered in ${report.registryPath}`,
    report.purgeRequested
      ? "  config: --purge removed nothing; tracehound keeps no configuration of its own"
      : "  config: tracehound keeps no configuration of its own, so there is nothing to purge",
    '  archives: cmon-logging archives stay untouched; run "npm uninstall -g @cmoniq/cmoniq-tracehound" to remove the CLI itself',
  ]
  return lines.join("\n")
}
