/**
 * Optional Pro extension seam for tracehound Free Core (SRQ-TRH-009).
 *
 * When a compatible extension package (by default `@cmoniq-pro/tracehound-pro`, with fallbacks to
 * `tools["tracehound-pro"].extensionEntry` in `cmoniq-tools.json` and
 * `<XDG data root>/cmoniq/pro/tracehound-pro/`, or an explicit override in `TRACEHOUND_EXTENSION`)
 * is installed alongside tracehound, tracehound delegates the Pro commands (`diff`, `report`, `ui`)
 * to its `createTracehoundExtension()` factory and lists them in `--help`. When no extension is
 * installed (or `TRACEHOUND_EXTENSION=""`), Free Core runs unchanged with zero nagging and refuses
 * Pro commands with exit code 2.
 */
import type { Logger } from "@cmoniq/cmoniq-logging"
import {
  isExtensionModuleNotFound,
  resolveRegistryExtensionEntry,
  resolveXdgProExtensionEntry,
  toImportSpecifier,
} from "./extension-resolve.js"

/** Default package name probed for the optional tracehound Pro extension. */
export const DEFAULT_TRACEHOUND_EXTENSION = "@cmoniq-pro/tracehound-pro"

/** Optional dependency-injection hooks for deterministic extension resolution tests. */
export interface TracehoundExtensionLoadOptions {
  readonly importModule?: (specifier: string) => Promise<unknown>
}

/** Commands delegated to an installed tracehound Pro extension. */
export const PRO_COMMANDS = ["diff", "report", "ui"] as const

/** One command owned by the optional Pro extension. */
export type ProCommandName = (typeof PRO_COMMANDS)[number]

/** True when `word` is one of the Pro commands delegated across the extension seam. */
export function isProCommand(word: string): word is ProCommandName {
  return (PRO_COMMANDS as readonly string[]).includes(word)
}

/** One command advertised by a loaded tracehound extension for `--help` output. */
export interface TracehoundExtensionCommand {
  readonly name: ProCommandName
  readonly summary: string
}

/** Execution context passed by tracehound into an extension command handler. */
export interface TracehoundExtensionCommandContext {
  readonly command: ProCommandName
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly logger: Logger
  /** Executable display name used in usage and refusal text ("tracehound" or "tracehound-pro"). */
  readonly binName: string
}

/** Contract implemented by a loaded tracehound Pro extension. */
export interface TracehoundExtension {
  readonly name: string
  readonly commands: readonly TracehoundExtensionCommand[]
  runCommand(context: TracehoundExtensionCommandContext): Promise<number>
}

/** Factory function exported by a tracehound Pro extension module. */
export type TracehoundExtensionFactory = () => TracehoundExtension

/** Result of probing and loading an optional tracehound Pro extension. */
export type TracehoundExtensionLoadResult =
  | { readonly status: "loaded"; readonly extension: TracehoundExtension; readonly specifier: string }
  | { readonly status: "absent"; readonly specifier: string | null }
  | { readonly status: "invalid"; readonly specifier: string; readonly reason: string }

function isValidExtension(value: unknown): value is TracehoundExtension {
  if (value === null || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  if (typeof candidate["name"] !== "string" || candidate["name"].trim() === "") return false
  if (typeof candidate["runCommand"] !== "function") return false
  if (!Array.isArray(candidate["commands"])) return false
  return candidate["commands"].every(
    (entry) =>
      entry !== null &&
      typeof entry === "object" &&
      typeof (entry as { name?: unknown }).name === "string" &&
      isProCommand((entry as { name: string }).name) &&
      typeof (entry as { summary?: unknown }).summary === "string",
  )
}

function warnInvalid(logger: Logger | undefined, specifier: string, reason: string, event: string): void {
  const message = `WARNING: tracehound could not load Pro extension "${specifier}": ${reason}. Free Core commands continue unaffected.`
  if (logger) {
    logger.warn(message, { event, extension: specifier })
  } else {
    process.stderr.write(`${message}\n`)
  }
}

async function tryImportCandidate(
  target: string,
  logger: Logger | undefined,
  importModule: (specifier: string) => Promise<unknown>,
): Promise<TracehoundExtensionLoadResult> {
  let mod: unknown
  try {
    mod = await importModule(toImportSpecifier(target))
  } catch (error) {
    if (isExtensionModuleNotFound(error, target, DEFAULT_TRACEHOUND_EXTENSION)) {
      return { status: "absent", specifier: target }
    }
    const reason = error instanceof Error ? error.message : String(error)
    warnInvalid(logger, target, reason, "tracehound.extension.failed")
    return { status: "invalid", specifier: target, reason }
  }

  const factory = (mod as { createTracehoundExtension?: unknown }).createTracehoundExtension
  if (typeof factory !== "function") {
    const reason = "module does not export a valid createTracehoundExtension() factory"
    warnInvalid(logger, target, reason, "tracehound.extension.invalid")
    return { status: "invalid", specifier: target, reason }
  }

  let extension: unknown
  try {
    extension = (factory as TracehoundExtensionFactory)()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    warnInvalid(logger, target, `createTracehoundExtension() threw: ${reason}`, "tracehound.extension.invalid")
    return { status: "invalid", specifier: target, reason }
  }

  if (!isValidExtension(extension)) {
    const reason = "createTracehoundExtension() returned an invalid extension descriptor"
    warnInvalid(logger, target, reason, "tracehound.extension.invalid")
    return { status: "invalid", specifier: target, reason }
  }

  return { status: "loaded", extension, specifier: target }
}

/**
 * Resolves and loads an optional tracehound Pro extension module.
 *
 * Precedence:
 * 1. Explicit `specifier` argument or `env.TRACEHOUND_EXTENSION` (`""` disables loading with no fallbacks).
 * 2. Bare `@cmoniq-pro/tracehound-pro`.
 * 3. Existing absolute `tools["tracehound-pro"].extensionEntry` path in `cmoniq-tools.json`.
 * 4. Existing entry inside `<XDG data root>/cmoniq/pro/tracehound-pro/` (`package.json` `main` or `dist/src/index.js`).
 */
export async function loadTracehoundExtension(
  env: NodeJS.ProcessEnv = process.env,
  logger?: Logger,
  specifier?: string,
  options: TracehoundExtensionLoadOptions = {},
): Promise<TracehoundExtensionLoadResult> {
  // connection: outside — the Pro package of tracehound
  const importModule = options.importModule ?? ((target: string) => import(target))

  const explicit = specifier !== undefined ? specifier : env["TRACEHOUND_EXTENSION"]
  if (explicit !== undefined) {
    if (explicit.trim() === "") return { status: "absent", specifier: null }
    return tryImportCandidate(explicit, logger, importModule)
  }

  const candidates: Array<() => string | undefined> = [
    () => DEFAULT_TRACEHOUND_EXTENSION,
    () => resolveRegistryExtensionEntry(env),
    () => resolveXdgProExtensionEntry(env),
  ]

  for (const nextCandidate of candidates) {
    const candidate = nextCandidate()
    if (candidate === undefined) continue
    const outcome = await tryImportCandidate(candidate, logger, importModule)
    if (outcome.status !== "absent") return outcome
  }

  return { status: "absent", specifier: DEFAULT_TRACEHOUND_EXTENSION }
}
