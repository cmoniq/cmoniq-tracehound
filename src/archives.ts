/**
 * The archives of cmon-logging, read.
 *
 * The archives are the text files and the JSONL files that the family of programs writes. The
 * lines are parsed by the library itself (`parseLogLine`), so tracehound never reads a format
 * of its own and never opens the store of another tool.
 */
import { readdirSync, readFileSync, type Dirent } from "node:fs"
import { basename, dirname, join, relative, sep } from "node:path"
import { parseLogLine } from "@cmoniq/cmoniq-logging"

/** What an archive holds: the lines of one run, or the lines of one session. */
export type ArchiveKind = "run" | "session"

/** One line of an archive, with the archive it came from. */
export interface ArchiveLine {
  /** The path of the archive, relative to the folder that was read. */
  readonly archive: string
  /** The program that wrote the line. */
  readonly program: string
  readonly kind: ArchiveKind
  /** The session of the archive, when the archive holds a session. */
  readonly session: string | null
  readonly timestamp: string
  /** The moment of the line in milliseconds since the epoch; null when the timestamp is unreadable. */
  readonly time: number | null
  readonly level: string
  readonly event: string | null
  readonly message: string
  /** The trace of the line. */
  readonly trace: string | null
  /** The session of the run that wrote the line. */
  readonly sessionKey: string | null
  /** The fields of the line: an object in a JSONL archive, the text of the fields in a text archive. */
  readonly fields: unknown
}

/** The archives of a folder, read. */
export interface ArchiveScan {
  readonly root: string
  /** The number of archives that were read. */
  readonly files: number
  readonly lines: ArchiveLine[]
  /** The number of lines that no parser of the library recognized. */
  readonly skipped: number
  /** The folders that could not be read; empty when every folder was read. */
  readonly unreadable: readonly string[]
}

const ARCHIVE_EXTENSIONS = [".log", ".jsonl"]
const SUMMARY_FILE_PATTERN = /_csummary(\.\d+)?\.log$/
const STAMP_PATTERN = /^\d{8}_\d{6}_\d{3}_(.*)$/
const SESSION_PATTERN = /^session_(.+)$/
const SEVERITY_SUFFIX_PATTERN = /_(WARN|ERROR|ERR)$/
const PID_SUFFIX_PATTERN = /_\d+(_\d+)*$/

/** The event of the line that closes the archive of a run. */
const RUN_FINISHED_EVENT = ".run.finished"

/** The field of the end line that carries the identity of the build of the run. */
const BUILD_IDENTITY_FIELD = "build_id"

/** The field of the text form of the fields: `build_id=<value>`. */
const BUILD_IDENTITY_PATTERN = new RegExp(`(?:^|\\s)${BUILD_IDENTITY_FIELD}=("[^"]*"|\\S+)`)

/**
 * The identity of a build that no archive recorded.
 *
 * The word is the one that cmon-logging writes when the build it loaded carries no identity, so
 * that a reader of the archives and a reader of the run logs name the missing identity the same
 * way.
 */
export const UNKNOWN_BUILD_IDENTITY = "unknown"

/** True when the file is an archive of the family and not the summary of one. */
export function isArchiveName(name: string): boolean {
  if (SUMMARY_FILE_PATTERN.test(name)) return false
  return ARCHIVE_EXTENSIONS.some((extension) => name.endsWith(extension))
}

/** The archives below a folder and the folders that could not be read. */
interface ArchiveWalk {
  readonly files: string[]
  readonly unreadable: string[]
}

/**
 * Walks a folder and reads what is below it.
 *
 * A folder that the process may not read is not an empty folder: it is a folder whose archives
 * are missing from the answer, so the reader has to hear about it. A folder that does not exist
 * is not one of them - nothing has ever been written there.
 */
function walkArchives(root: string): ArchiveWalk {
  const files: string[] = []
  const unreadable: string[] = []

  const visit = (folder: string): void => {
    let entries: Dirent[]
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== "ENOENT" && code !== "ENOTDIR") unreadable.push(folder)
      return
    }
    for (const entry of entries) {
      const full = join(folder, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile() && isArchiveName(entry.name)) files.push(full)
    }
  }

  visit(root)
  return { files: files.sort(), unreadable: unreadable.sort() }
}

/** The archives below a folder, the folders of the programs included. */
export function listArchiveFiles(root: string): string[] {
  return walkArchives(root).files
}

/** The folders below a root that exist but could not be read. */
export function unreadableFolders(root: string): string[] {
  return walkArchives(root).unreadable
}

/** The identity of one archive: which program wrote it and what it holds. */
export interface ArchiveIdentity {
  /** The path of the archive, relative to the folder that was read. */
  readonly archive: string
  readonly program: string
  readonly kind: ArchiveKind
  readonly session: string | null
}

/** The program of an archive: the folder that holds it, or its own name. */
export function programOfArchive(fileName: string, folderName: string): {
  program: string
  kind: ArchiveKind
  session: string | null
} {
  const base = fileName.replace(/\.(log|jsonl)$/, "")
  const session = SESSION_PATTERN.exec(base)
  if (session) return { program: folderName, kind: "session", session: session[1] }
  const stamped = STAMP_PATTERN.exec(base)
  const rest = stamped ? stamped[1] : base
  const program = rest.replace(SEVERITY_SUFFIX_PATTERN, "").replace(PID_SUFFIX_PATTERN, "")
  return { program: program === "" ? folderName : program, kind: "run", session: null }
}

/** The identity of the archive at a path, seen from the folder that was read. */
export function describeArchive(root: string, filePath: string): ArchiveIdentity {
  const segments = relative(root, filePath).split(sep)
  const fileName = segments[segments.length - 1]
  const folderName = segments.length > 1 ? segments[0] : basename(dirname(root))
  const fromName = programOfArchive(fileName, folderName)
  return {
    archive: segments.join("/"),
    program: segments.length > 1 ? segments[0] : fromName.program,
    kind: fromName.kind,
    session: fromName.session,
  }
}

/** The moment of a timestamp of an archive, in milliseconds since the epoch; null when it cannot be read. */
export function timeOf(timestamp: string): number | null {
  const moment = new Date(timestamp).getTime()
  return Number.isNaN(moment) ? null : moment
}

/** The lines of one archive, read and parsed by the library. */
export function readArchiveLines(root: string, filePath: string): {
  lines: ArchiveLine[]
  skipped: number
} {
  const identity = describeArchive(root, filePath)
  let content: string
  try {
    content = readFileSync(filePath, "utf8")
  } catch {
    return { lines: [], skipped: 0 }
  }

  const lines: ArchiveLine[] = []
  let skipped = 0
  for (const raw of content.split("\n")) {
    if (raw.trim() === "") continue
    const parsed = parseLogLine(raw)
    if (!parsed) {
      skipped += 1
      continue
    }
    lines.push({
      archive: identity.archive,
      program: identity.program,
      kind: identity.kind,
      session: identity.session,
      timestamp: parsed.timestamp,
      time: timeOf(parsed.timestamp),
      level: parsed.level,
      event: parsed.event ?? null,
      message: parsed.message,
      trace: parsed.traceId ?? null,
      sessionKey: parsed.correlation?.cmon_session ?? null,
      fields: parsed.fields ?? null,
    })
  }
  return { lines, skipped }
}

/** True when the line is the end line of a run: the line that closes the archive of the run. */
export function isRunEndLine(line: ArchiveLine): boolean {
  return line.event !== null && line.event.endsWith(RUN_FINISHED_EVENT)
}

/**
 * The identity of the build that every archive of the lines recorded.
 *
 * The end line of a run carries the identity of the build the run was made of, and the map holds
 * it for every archive whose run recorded one. An archive that recorded none - an archive of a
 * build that is older than the identity, or the archive of a session, which has no end line at
 * all - is not in the map, and the caller names it unknown. The identity is read as it was
 * recorded and never guessed: the checkout of the machine that reads the archive is never asked
 * which build it holds.
 */
export function buildIdentitiesByArchive(lines: readonly ArchiveLine[]): Map<string, string> {
  const identities = new Map<string, string>()
  for (const line of lines) {
    if (!isRunEndLine(line)) continue
    const identity = identityField(line.fields)
    if (identity === null || identities.has(line.archive)) continue
    identities.set(line.archive, identity)
  }
  return identities
}

/**
 * The identity of the build in the fields of a line.
 *
 * The fields are an object in a JSONL archive and the text of the fields in a text archive, so
 * both forms are read; a text field is a list of `key=value` pairs.
 */
function identityField(fields: unknown): string | null {
  if (typeof fields === "string") {
    const match = BUILD_IDENTITY_PATTERN.exec(fields)
    if (match === null) return null
    return unquoted(match[1])
  }
  if (fields !== null && typeof fields === "object" && !Array.isArray(fields)) {
    const value = (fields as Record<string, unknown>)[BUILD_IDENTITY_FIELD]
    if (typeof value === "string" && value !== "") return value
  }
  return null
}

/** The value of a field of a text archive, without the quotes it may carry. */
function unquoted(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"')) return value
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === "string" ? parsed : value
  } catch {
    return value
  }
}

/** Every archive below a folder, read. */
export function scanArchives(root: string): ArchiveScan {
  const walk = walkArchives(root)
  const lines: ArchiveLine[] = []
  let skipped = 0
  for (const file of walk.files) {
    const read = readArchiveLines(root, file)
    for (const line of read.lines) lines.push(line)
    skipped += read.skipped
  }
  lines.sort((left, right) => (left.time ?? 0) - (right.time ?? 0))
  return { root, files: walk.files.length, lines, skipped, unreadable: walk.unreadable }
}
