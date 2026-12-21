/**
 * The archives of the tests: one text archive, one JSONL archive, one session archive and one
 * summary file that must never be read as an archive, and the archives of the runs that recorded
 * the identity of their build.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** The trace of the text archive and of the session archive. */
export const TEXT_TRACE = "01JTRACE1"
/** The trace of the JSONL archive. */
export const JSONL_TRACE = "01JTRACE2"
/** The session of the text archive. */
const TEXT_SESSION = "host:ses_one"
/** The session of the JSONL archive. */
const JSONL_SESSION = "host:ses_two"
/** The session of the archives that carry the identity of their build. */
const BUILD_SESSION = "host:ses_build"

function textLine(
  timestamp: string,
  level: string,
  message: string,
  event: string,
  trace: string,
  session?: string,
  fields?: string,
): string {
  const parts = [
    `${timestamp} | ${level.padEnd(8)} | mytool:run:1 | tester | ${message}`,
    fields === undefined ? `event=${event}` : `event=${event} ${fields}`,
    `cmon_trace=${trace}`,
  ]
  if (session !== undefined) parts.push(`cmon_session=${session}`)
  return parts.join(" | ")
}

function jsonLine(
  timestamp: string,
  level: string,
  program: string,
  message: string,
  event: string,
  trace: string,
  session: string,
  fields?: Record<string, unknown>,
): string {
  return JSON.stringify({
    ts: timestamp,
    level,
    program,
    pid: 4242,
    caller: `${program}:run:1`,
    user: "tester",
    cmon_trace: trace,
    cmon_session: session,
    event,
    msg: message,
    fields: fields ?? { count: 2 },
  })
}

/** Writes the archives of the tests below a folder and answers with its path. */
export function writeFixtureArchives(root: string): string {
  mkdirSync(join(root, "mytool"), { recursive: true })
  mkdirSync(join(root, "other"), { recursive: true })

  writeFileSync(
    join(root, "mytool", "20260101_120000_000_mytool.log"),
    [
      textLine("2026-01-01 12:00:00.000+00:00", "INFO", "the run started", "mytool.run.started", TEXT_TRACE, TEXT_SESSION),
      textLine("2026-01-01 12:00:01.000+00:00", "INFO", "the work is done", "mytool.work.done", TEXT_TRACE, TEXT_SESSION),
      textLine("2026-01-01 12:00:02.000+00:00", "WARN", "the work was slow", "mytool.work.slow", TEXT_TRACE, TEXT_SESSION),
      textLine("2026-01-01 12:00:03.000+00:00", "ERROR", "the work failed", "mytool.work.failed", TEXT_TRACE, TEXT_SESSION),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "mytool", "session_host__ses_one.log"),
    [
      textLine("2026-01-01 12:00:04.000+00:00", "INFO", "the session line", "mytool.session.line", TEXT_TRACE),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "mytool", "mytool_csummary.log"),
    [
      textLine("2026-01-01 12:00:00.000+00:00", "INFO", "the run started", "mytool.run.started", TEXT_TRACE, TEXT_SESSION),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "other", "20260101_130000_000_other.jsonl"),
    [
      jsonLine("2026-01-01T13:00:00.000Z", "INFO", "other", "the other run started", "other.run.started", JSONL_TRACE, JSONL_SESSION),
      jsonLine("2026-01-01T13:00:01.000Z", "WARN", "other", "the other run is slow", "other.work.slow", JSONL_TRACE, JSONL_SESSION),
      "",
    ].join("\n"),
    "utf8",
  )

  return root
}

/**
 * The archives of a folder that holds a text archive and a JSONL archive whose moments do not
 * compare as their texts do: the text archive is the newer one, but its text sorts before the
 * text of the JSONL archive.
 */
export function writeMixedFormatArchives(root: string): string {
  mkdirSync(join(root, "mixed"), { recursive: true })

  writeFileSync(
    join(root, "mixed", "20260101_150000_000_mixed.log"),
    [
      textLine("2026-01-01 15:00:00.000+00:00", "INFO", "the newer text run", "mixed.run.started", "01JMIXEDTEXT"),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "mixed", "20260101_090000_000_mixed.jsonl"),
    [
      jsonLine("2026-01-01T09:00:00.000Z", "INFO", "mixed", "the older jsonl run", "mixed.run.started", "01JMIXEDJSON", "host:ses_mixed"),
      "",
    ].join("\n"),
    "utf8",
  )

  return root
}

/** The trace of the archives of the telemetry. */
const TELEMETRY_TRACE = "01JTRACETELE"

/** The session of the archives of the telemetry, with the host of the machine before it. */
const TELEMETRY_SESSION = "dev-box:ses_telemetry"

/** The prompt, the code, the path and the hostname that the export must never hold. */
export const TELEMETRY_SECRETS = [
  "refactor the parser of the tool",
  "do-not-leak",
  "/workspace/app/.config/cmoniq",
  "dev-box.example.invalid",
] as const

/**
 * A text archive whose fields carry the telemetry of a call.
 *
 * The fields of a text archive are the text after the event, so the numbers of the call are
 * read from the text and not from an object.
 */
function telemetryTextLine(
  timestamp: string,
  level: string,
  message: string,
  event: string,
  fields: string,
): string {
  return [
    `${timestamp} | ${level.padEnd(8)} | gateway:handle:1 | tester | ${message}`,
    `event=${event} ${fields}`,
    `cmon_trace=${TELEMETRY_TRACE}`,
    `cmon_session=${TELEMETRY_SESSION}`,
  ].join(" | ")
}

/**
 * The archives of the builds: two runs of a text archive that recorded a build each, a run of a
 * JSONL archive that recorded one, and a legacy archive whose run recorded none.
 *
 * The end line of a run carries the identity of the build the run was made of, so the two runs of
 * the text archive stand for two builds of the same program.
 */
export function writeBuildIdentityArchives(root: string): string {
  mkdirSync(join(root, "mytool"), { recursive: true })
  mkdirSync(join(root, "other"), { recursive: true })
  mkdirSync(join(root, "legacy"), { recursive: true })

  writeFileSync(
    join(root, "mytool", "20260103_120000_000_mytool.log"),
    [
      textLine(
        "2026-01-03 12:00:00.000+00:00",
        "INFO",
        "the run started",
        "mytool.run.started",
        "01JBUILD1",
        BUILD_SESSION,
      ),
      textLine(
        "2026-01-03 12:00:01.000+00:00",
        "INFO",
        "the run finished",
        "mytool.run.finished",
        "01JBUILD1",
        BUILD_SESSION,
        "outcome=ok exit_code=0 duration_ms=12 warnings=0 errors=0 build_id=1111111111111111",
      ),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "mytool", "20260103_130000_000_mytool.log"),
    [
      textLine(
        "2026-01-03 13:00:00.000+00:00",
        "INFO",
        "the run started",
        "mytool.run.started",
        "01JBUILD2",
        BUILD_SESSION,
      ),
      textLine(
        "2026-01-03 13:00:01.000+00:00",
        "INFO",
        "the run finished",
        "mytool.run.finished",
        "01JBUILD2",
        BUILD_SESSION,
        "outcome=ok exit_code=0 duration_ms=7 warnings=0 errors=0 build_id=2222222222222222",
      ),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "other", "20260103_140000_000_other.jsonl"),
    [
      jsonLine(
        "2026-01-03T14:00:00.000Z",
        "INFO",
        "other",
        "the run started",
        "other.run.started",
        "01JBUILD3",
        "host:ses_other",
      ),
      jsonLine(
        "2026-01-03T14:00:01.000Z",
        "INFO",
        "other",
        "the run finished",
        "other.run.finished",
        "01JBUILD3",
        "host:ses_other",
        { outcome: "ok", exit_code: 0, duration_ms: 3, warnings: 0, errors: 0, build_id: "3333333333333333" },
      ),
      "",
    ].join("\n"),
    "utf8",
  )

  // The archive of a build that is older than the identity: its run has no end line at all.
  writeFileSync(
    join(root, "legacy", "20260103_150000_000_legacy.log"),
    [
      textLine(
        "2026-01-03 15:00:00.000+00:00",
        "INFO",
        "the run started",
        "legacy.run.started",
        "01JBUILD4",
        BUILD_SESSION,
      ),
      "",
    ].join("\n"),
    "utf8",
  )

  return root
}

/**
 * The archives of the diagnostics: one text archive and one JSONL archive that carry the
 * telemetry of the calls.
 *
 * The JSONL archive carries a prompt, a piece of code, a path and a hostname in its fields: the
 * export reads the numbers of the allowlist and leaves every other field where it is.
 */
export function writeTelemetryArchives(root: string): string {
  mkdirSync(join(root, "gateway"), { recursive: true })
  mkdirSync(join(root, "office"), { recursive: true })

  writeFileSync(
    join(root, "gateway", "20260102_100000_000_gateway.log"),
    [
      telemetryTextLine(
        "2026-01-02 10:00:00.000+00:00",
        "INFO",
        "the call was answered",
        "gateway.call.answered",
        "bytes_in=101430 bytes_out=2688181 tokens_in=24569 tokens_out=19928 " +
          "cache_read_tokens=624128 cache_write_tokens=null cuts=576 cuts_deferred=291 duration_ms=84939",
      ),
      telemetryTextLine(
        "2026-01-02 10:00:05.000+00:00",
        "WARN",
        "the call was slow",
        "gateway.call.slow",
        "bytes_in=10 bytes_out=20 tokens_in=1 tokens_out=2 " +
          "cache_read_tokens=0 cache_write_tokens=128 cuts=1 cuts_deferred=0 duration_ms=1200",
      ),
      "",
    ].join("\n"),
    "utf8",
  )

  writeFileSync(
    join(root, "office", "20260102_110000_000_office.jsonl"),
    [
      JSON.stringify({
        ts: "2026-01-02T11:00:00.000Z",
        level: "ERROR",
        program: "office",
        pid: 4242,
        caller: "office:run:1",
        user: "tester",
        cmon_trace: TELEMETRY_TRACE,
        cmon_session: TELEMETRY_SESSION,
        event: "office.call.failed",
        msg: "the call failed",
        fields: {
          bytes_in: 2048,
          bytes_out: 4096,
          tokens_in: 100,
          tokens_out: 200,
          cache_read_tokens: 0,
          cache_write_tokens: 512,
          cuts: 3,
          cuts_deferred: 1,
          duration_ms: 500,
          prompt: "please refactor the parser of the tool",
          code: "const secret = 'do-not-leak'",
          path: "/workspace/app/.config/cmoniq/cmoniq-tools.json",
          host: "dev-box.example.invalid",
        },
      }),
      "",
    ].join("\n"),
    "utf8",
  )

  return root
}
