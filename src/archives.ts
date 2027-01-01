/**
 * The archives of cmon-logging, read.
 *
 * The archives are the text files and the JSONL files that the family of programs writes. The
 * lines are parsed by the library itself (`parseLogLine`), so tracehound never reads a format
 * of its own and never opens the store of another tool.
 */
import { closeSync, openSync, readdirSync, readSync, statSync, type Dirent } from "node:fs"
import { basename, dirname, join, relative, sep } from "node:path"
import { StringDecoder } from "node:string_decoder"
import { connectFrom, parseLogLine } from "@cmoniq/cmoniq-logging"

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

/** Pre-filters applied before reading archive folders and files from disk. */
export interface ScanOptions {
  readonly program?: string | null
  readonly since?: Date | null
}

/** Chunk size for streaming reads so large archives never allocate whole-file strings in heap. */
const STREAM_CHUNK_BYTES = 64 * 1024

/** Safety margin for coarse filesystem mtime granularity when pruning files older than `--since`. */
const MTIME_SKEW_MARGIN_MS = 1000

const ARCHIVE_EXTENSIONS = [".log", ".jsonl"]
const SUMMARY_FILE_PATTERN = /_csummary(\.\d+)?\.log$/
const STAMP_PATTERN = /^\d{8}_\d{6}_\d{3}_(.*)$/
const SESSION_PATTERN = /^session_(.+)$/
const SEVERITY_SUFFIX_PATTERN = /_(WARN|ERROR|ERR)$/
const PID_SUFFIX_PATTERN = /_\d+(_\d+)*$/

/** The event of the line that closes the archive of a run. */
export const RUN_FINISHED_EVENT = ".run.finished"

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
export interface ArchiveWalk {
  readonly files: string[]
  readonly unreadable: string[]
}

/**
 * Walks a folder and selects archive files matching the optional pre-filters.
 *
 * When `options.program` is set, unrelated program subfolders are never opened; when `options.since`
 * is set, archive files whose mtime precedes the window (minus `MTIME_SKEW_MARGIN_MS`) are pruned
 * without opening them. A folder that must be read and cannot be read is reported in `unreadable`.
 */
export function walkArchiveFiles(root: string, options: ScanOptions = {}): ArchiveWalk {
  connectFrom("logs", "file")
  const files: string[] = []
  const unreadable: string[] = []
  const program = options.program ?? null
  const mtimeCutoff = options.since ? options.since.getTime() - MTIME_SKEW_MARGIN_MS : null

  const withinMtime = (full: string): boolean => {
    if (mtimeCutoff === null) return true
    try {
      return statSync(full).mtimeMs >= mtimeCutoff
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      return code !== "ENOENT"
    }
  }

  const visit = (folder: string, depth: number): void => {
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
      if (entry.isDirectory()) {
        if (depth === 0 && program !== null && entry.name !== program) continue
        visit(full, depth + 1)
      } else if (entry.isFile() && isArchiveName(entry.name)) {
        if (depth === 0 && program !== null && describeArchive(root, full).program !== program) {
          continue
        }
        if (!withinMtime(full)) continue
        files.push(full)
      }
    }
  }

  visit(root, 0)
  return { files: files.sort(), unreadable: unreadable.sort() }
}

/** The archives below a folder, the folders of the programs included. */
export function listArchiveFiles(root: string, options?: ScanOptions): string[] {
  return walkArchiveFiles(root, options).files
}

/** The folders below a root that exist but could not be read. */
export function unreadableFolders(root: string, options?: ScanOptions): string[] {
  return walkArchiveFiles(root, options).unreadable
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

/** How the name of a session archive writes the `:` of a session id: a file name cannot hold a `:`. */
const ARCHIVE_NAME_COLON = "__"

/** True when the archive is the session archive of the whole id, given with or without its host. */
export function isArchiveOfSession(archiveSession: string | null, id: string): boolean {
  if (archiveSession === null) return false
  const name = id.replaceAll(":", ARCHIVE_NAME_COLON)
  return archiveSession === name || archiveSession.endsWith(`${ARCHIVE_NAME_COLON}${name}`)
}

/** True when a line belongs to the session of the whole id: the line names it, or its archive does. */
export function isLineOfSession(
  sessionKey: string | null,
  archiveSession: string | null,
  id: string,
): boolean {
  if (sessionKey !== null && (sessionKey === id || sessionKey.endsWith(`:${id}`))) return true
  return isArchiveOfSession(archiveSession, id)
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

/** Allocates a reusable chunk buffer for sequential `streamArchiveFile` calls. */
export function createStreamBuffer(): Buffer {
  return Buffer.allocUnsafe(STREAM_CHUNK_BYTES)
}

/**
 * Streams one archive file in fixed-size UTF-8 chunks and delivers parsed lines to `onLine`.
 *
 * When `shouldParseRaw` returns false for a raw line, `parseLogLine` is skipped completely so
 * selective queries (`trace`, `session`, `problems`) avoid parsing unrelated lines.
 */
export function streamArchiveFile(
  root: string,
  filePath: string,
  onLine: (line: ArchiveLine) => void,
  shouldParseRaw?: (raw: string, identity: ArchiveIdentity) => boolean,
  readBuffer?: Buffer,
): { parsed: number; skipped: number } {
  const identity = describeArchive(root, filePath)
  let fd: number
  try {
    fd = openSync(filePath, "r")
  } catch {
    return { parsed: 0, skipped: 0 }
  }

  const buffer = readBuffer ?? Buffer.allocUnsafe(STREAM_CHUNK_BYTES)
  const decoder = new StringDecoder("utf8")
  let carry = ""
  let parsedCount = 0
  let skipped = 0

  const handleRaw = (raw: string): void => {
    if (raw.trim() === "") return
    if (shouldParseRaw !== undefined && !shouldParseRaw(raw, identity)) return
    const parsed = parseLogLine(raw)
    if (!parsed) {
      skipped += 1
      return
    }
    parsedCount += 1
    onLine({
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

  try {
    while (true) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      const chunk = carry + decoder.write(buffer.subarray(0, bytesRead))
      const parts = chunk.split("\n")
      carry = parts.pop() ?? ""
      for (const raw of parts) handleRaw(raw)
    }
    const tail = carry + decoder.end()
    if (tail.length > 0) {
      for (const raw of tail.split("\n")) handleRaw(raw)
    }
  } catch {
    return { parsed: parsedCount, skipped }
  } finally {
    closeSync(fd)
  }
  return { parsed: parsedCount, skipped }
}

/** The lines of one archive, read and parsed by the library. */
export function readArchiveLines(root: string, filePath: string): {
  lines: ArchiveLine[]
  skipped: number
} {
  const lines: ArchiveLine[] = []
  const { skipped } = streamArchiveFile(root, filePath, (line) => lines.push(line))
  return { lines, skipped }
}

/** True when the line is the end line of a run: the line that closes the archive of the run. */
export function isRunEndLine(line: ArchiveLine): boolean {
  return line.event !== null && line.event.endsWith(RUN_FINISHED_EVENT)
}

/** The build identity recorded by a single run-end line, or null otherwise. */
export function buildIdentityOfLine(line: ArchiveLine): string | null {
  if (!isRunEndLine(line)) return null
  return identityField(line.fields)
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

/** Every matching archive below a folder, read. */
export function scanArchives(root: string, options?: ScanOptions): ArchiveScan {
  const walk = walkArchiveFiles(root, options)
  const lines: ArchiveLine[] = []
  let skipped = 0
  for (const file of walk.files) {
    const result = streamArchiveFile(root, file, (line) => lines.push(line))
    skipped += result.skipped
  }
  lines.sort((left, right) => (left.time ?? 0) - (right.time ?? 0))
  return { root, files: walk.files.length, lines, skipped, unreadable: walk.unreadable }
}
