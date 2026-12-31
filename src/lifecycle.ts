/**
 * Lifecycle commands for tracehound: `init`, `update`, and `doctor`.
 *
 * Complements `uninstallTracehound` in `skills.ts` to provide the uniform 4-command lifecycle.
 */
import { accessSync, constants, existsSync } from "node:fs"
import { resolve } from "node:path"
import {
  cmoniqToolsPath,
  readCmoniqToolsRegistry,
  readConnectionData,
  readMapExtension,
  upsertCmoniqToolEntry,
  xdgStateHome,
  type TelemetryDoctorStatus,
} from "@cmoniq/cmoniq-config"
import {
  formatDoctorConnectionLines,
  inspectDoctorConnections,
  type DoctorConnectionsReport,
} from "@cmoniq/cmoniq-map"
import type { AgenticIde } from "@cmoniq/cmoniq-ide-adapter"
import {
  checkTracehoundSkills,
  deckFolder,
  installTracehoundSkills,
  tracehoundPushFunction,
  type SkillCommandInput,
  type TracehoundSkillInstallReport,
} from "./skills.js"
import { readTracehoundTelemetryStatus } from "./telemetry.js"

const TOOL_NAME = "tracehound"
const TOOL_PACKAGE = "@cmoniq/cmoniq-tracehound"

/** Inputs for `initTracehound`. */
export interface TracehoundInitInput extends SkillCommandInput {
  readonly yes?: boolean
}

/** Structured result of `tracehound init`. */
export interface TracehoundInitReport {
  readonly command: "init"
  readonly ok: true
  readonly tool: typeof TOOL_NAME
  readonly applied: boolean
  readonly registryPath: string
  readonly skills: TracehoundSkillInstallReport
}

/** Structured result of `tracehound update`. */
export interface TracehoundUpdateReport {
  readonly command: "update"
  readonly ok: true
  readonly tool: typeof TOOL_NAME
  readonly registryPath: string
  readonly dryRun: boolean
  readonly skills: TracehoundSkillInstallReport
}

/** One diagnostic check reported by `tracehound doctor`. */
export interface TracehoundDoctorCheck {
  readonly name: string
  readonly ok: boolean
  readonly detail: string
  readonly remediation?: string
}

/** Structured result of `tracehound doctor`. */
export interface TracehoundDoctorReport {
  readonly command: "doctor"
  readonly ok: boolean
  readonly tool: typeof TOOL_NAME
  readonly registryPath: string
  readonly archiveDir: string
  readonly telemetry: TelemetryDoctorStatus
  readonly checks: readonly TracehoundDoctorCheck[]
  readonly connections: DoctorConnectionsReport
}

function resolveArchiveDir(dir: string | undefined, env: NodeJS.ProcessEnv): string {
  if (dir !== undefined) return resolve(dir)
  const fromEnv = env.CMON_LOG_DIR?.trim()
  if (fromEnv) return resolve(fromEnv)
  return resolve(xdgStateHome(env), "cmon-logging")
}

function ensureRegistryPackage(env: NodeJS.ProcessEnv, folder: string | undefined): string {
  const registryPath = cmoniqToolsPath(env)
  const existing = readCmoniqToolsRegistry(registryPath).tools[TOOL_NAME]
  upsertCmoniqToolEntry(registryPath, TOOL_NAME, {
    ...existing,
    package: TOOL_PACKAGE,
    enabled: existing?.enabled ?? true,
    ...(folder === undefined ? {} : { rizzdeck: folder, pushFunction: tracehoundPushFunction(folder) }),
  })
  return registryPath
}

/** Initialize tracehound on the machine (previews without writing unless `yes` is true and not `dryRun`). */
export function initTracehound(input: TracehoundInitInput = {}): TracehoundInitReport {
  const env = input.env ?? process.env
  const applied = input.yes === true && input.dryRun !== true
  const registryPath = cmoniqToolsPath(env)
  const folder = input.deckFolder ?? deckFolder()
  const skills = installTracehoundSkills({
    ...(input.ide === undefined ? {} : { ide: input.ide }),
    ...(folder === undefined ? {} : { deckFolder: folder }),
    env,
    dryRun: !applied,
  })
  if (applied) {
    ensureRegistryPackage(env, folder)
  }
  return { command: "init", ok: true, tool: TOOL_NAME, applied, registryPath, skills }
}

/** Refresh tracehound's tools-registry entry and installed IDE skills. */
export function updateTracehound(input: SkillCommandInput = {}): TracehoundUpdateReport {
  const env = input.env ?? process.env
  const dryRun = input.dryRun === true
  const registryPath = cmoniqToolsPath(env)
  const folder = input.deckFolder ?? deckFolder()
  const skills = installTracehoundSkills({
    ...(input.ide === undefined ? {} : { ide: input.ide }),
    ...(folder === undefined ? {} : { deckFolder: folder }),
    env,
    dryRun,
  })
  if (!dryRun) {
    ensureRegistryPackage(env, folder)
  }
  return { command: "update", ok: true, tool: TOOL_NAME, registryPath, dryRun, skills }
}

/** Check archive readability, tools-registry entry, and installed IDE skills without modifying disk. */
export function doctorTracehound(input: {
  readonly dir?: string
  readonly ide?: AgenticIde
  readonly env?: NodeJS.ProcessEnv
  readonly deckFolder?: string
} = {}): TracehoundDoctorReport {
  const env = input.env ?? process.env
  const registryPath = cmoniqToolsPath(env)
  const archiveDir = resolveArchiveDir(input.dir, env)
  const checks: TracehoundDoctorCheck[] = []

  if (!existsSync(archiveDir)) {
    checks.push({
      name: "archives",
      ok: true,
      detail: `no archive directory yet at ${archiveDir} (will populate when tools log)`,
    })
  } else {
    try {
      accessSync(archiveDir, constants.R_OK)
      checks.push({ name: "archives", ok: true, detail: `archive directory readable at ${archiveDir}` })
    } catch (error) {
      checks.push({
        name: "archives",
        ok: false,
        detail: `archive directory unreadable at ${archiveDir}: ${error instanceof Error ? error.message : String(error)}`,
        remediation: `check read permissions on ${archiveDir}`,
      })
    }
  }

  try {
    const entry = readCmoniqToolsRegistry(registryPath).tools[TOOL_NAME]
    if (entry === undefined) {
      checks.push({
        name: "registry",
        ok: false,
        detail: `tracehound is not registered in ${registryPath}`,
        remediation: "tracehound init --yes",
      })
    } else if (entry.package !== TOOL_PACKAGE) {
      checks.push({
        name: "registry",
        ok: false,
        detail: `tracehound entry in ${registryPath} is missing package metadata`,
        remediation: "tracehound update",
      })
    } else {
      checks.push({ name: "registry", ok: true, detail: `tracehound registered in ${registryPath}` })
    }
  } catch (error) {
    checks.push({
      name: "registry",
      ok: false,
      detail: `registry unreadable at ${registryPath}: ${error instanceof Error ? error.message : String(error)}`,
      remediation: `repair ${registryPath} and run tracehound init --yes`,
    })
  }

  try {
    const report = checkTracehoundSkills({
      ...(input.ide === undefined ? {} : { ide: input.ide }),
      ...(input.deckFolder === undefined ? {} : { deckFolder: input.deckFolder }),
      env,
    })
    if (report.upToDate) {
      checks.push({ name: "skills", ok: true, detail: "installed tracehound skills are up to date" })
    } else {
      const parts = [
        report.missing.length > 0 ? `${report.missing.length} missing` : "",
        report.outdated.length > 0 ? `${report.outdated.length} outdated` : "",
        report.stale.length > 0 ? `${report.stale.length} stale` : "",
        report.leftOver.length > 0 ? `${report.leftOver.length} leftover` : "",
        report.rizzplays.length > 0
          ? `${report.rizzplays.length} rizzplay (${report.rizzplays.map((drift) => `${drift.state}: ${drift.path}`).join(", ")})`
          : "",
        report.recordedMissing.length > 0 ? `${report.recordedMissing.length} recorded missing` : "",
      ].filter(Boolean)
      checks.push({
        name: "skills",
        ok: false,
        detail: `tracehound skills need refresh (${parts.join(", ")})`,
        remediation: "tracehound update",
      })
    }
  } catch (error) {
    checks.push({
      name: "skills",
      ok: false,
      detail: `skill check failed: ${error instanceof Error ? error.message : String(error)}`,
      remediation: "tracehound update",
    })
  }

  return {
    command: "doctor",
    ok: checks.every((check) => check.ok),
    tool: TOOL_NAME,
    registryPath,
    archiveDir,
    telemetry: readTracehoundTelemetryStatus(env),
    checks,
    connections: inspectDoctorConnections(
      TOOL_NAME,
      () => readConnectionData(env),
      () => readMapExtension(env),
    ),
  }
}

/** Render human-readable output for `tracehound init`. */
export function renderInit(report: TracehoundInitReport): string {
  const lines = [
    report.applied ? "tracehound is initialized on the machine." : "tracehound init preview (no files changed):",
    `  registry: ${report.registryPath}`,
    `  skills: ${report.skills.written.length} ${report.applied ? "written" : "would be written"}, ${report.skills.unchanged.length} in step`,
  ]
  if (!report.applied) lines.push('  Run "tracehound init --yes" to apply these changes.')
  return lines.join("\n")
}

/** Render human-readable output for `tracehound update`. */
export function renderUpdate(report: TracehoundUpdateReport): string {
  return [
    report.dryRun ? "tracehound update preview (no files changed):" : "tracehound installation is up to date.",
    `  registry: ${report.registryPath}`,
    `  skills: ${report.skills.written.length} written, ${report.skills.unchanged.length} in step, ${report.skills.removed.length} removed`,
  ].join("\n")
}

/** Render human-readable output for `tracehound doctor`. */
export function renderDoctor(report: TracehoundDoctorReport): string {
  const lines = report.checks.map(
    (check) => `${check.ok ? "ok  " : "FAIL"} ${check.name}: ${check.detail}${check.remediation ? ` -> ${check.remediation}` : ""}`,
  )
  for (const line of formatDoctorConnectionLines(report.connections)) lines.push(`map  ${line}`)
  return lines.join("\n")
}
