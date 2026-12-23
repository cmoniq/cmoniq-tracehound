/**
 * tracehound - the library behind the command line: read the archives of cmon-logging and
 * answer the questions of an agent about them.
 */
export {
  buildIdentitiesByArchive,
  describeArchive,
  isArchiveName,
  isRunEndLine,
  listArchiveFiles,
  programOfArchive,
  readArchiveLines,
  scanArchives,
  timeOf,
  unreadableFolders,
  UNKNOWN_BUILD_IDENTITY,
  type ArchiveIdentity,
  type ArchiveKind,
  type ArchiveLine,
  type ArchiveScan,
} from "./archives.js"
export { defaultArchiveRoot, EXIT_FAILED, EXIT_USAGE, runCli } from "./cli.js"
export {
  anonymizedExport,
  buildExport,
  hashId,
  RedactorFailure,
  type DiagnosticsExport,
  type IdMetrics,
  type ProgramMetrics,
} from "./diagnostics.js"
export { DEFAULT_LIMIT, parseCommandLine, type ParsedCommandLine, type TracehoundOptions } from "./options.js"
export {
  filteredLines,
  problemsResult,
  runsResult,
  sessionResult,
  summaryResult,
  traceResult,
  type LineRecord,
  type LinesResult,
  type ProgramSummary,
  type QueryContext,
  type QueryResult,
  type RunsResult,
  type RunRecord,
  type SummaryResult,
} from "./queries.js"
export { renderJson, renderText } from "./report.js"
export {
  doctorTracehound,
  initTracehound,
  renderDoctor,
  renderInit,
  renderUpdate,
  updateTracehound,
  type TracehoundDoctorCheck,
  type TracehoundDoctorReport,
  type TracehoundInitInput,
  type TracehoundInitReport,
  type TracehoundUpdateReport,
} from "./lifecycle.js"
export {
  checkTracehoundSkills,
  deckFolder,
  installTracehoundSkills,
  removeTracehoundSkills,
  renderSkillCheck,
  renderSkillInstall,
  renderSkillRemove,
  renderUninstall,
  skillTargets,
  tracehoundDeck,
  uninstallTracehound,
  type SkillCommandInput,
  type TracehoundUninstallInput,
  type TracehoundUninstallReport,
} from "./skills.js"
export {
  attorneySessionId,
  composeSiblingLanes,
  cmoniqToolsPath,
  isOnPath,
  readInstalledTools,
  LANE_TIMEOUT_MS,
  SIBLING_LANES,
  type LaneRequest,
  type LaneResult,
  type SiblingLane,
} from "./siblings.js"
export { parseSince } from "./time-window.js"
export {
  COMMANDS,
  COMMAND_FLAGS,
  COMMAND_HELP,
  commandUsage,
  COMMON_FLAGS,
  FLAGS,
  flagHelp,
  flagsOf,
  rootUsage,
  type CommandName,
} from "./usage.js"
