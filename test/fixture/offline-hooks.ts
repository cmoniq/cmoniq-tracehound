/**
 * The hooks of the module loader for export-diagnostics failure-path tests.
 *
 * The redactor of the family is the second gate of the export, and a gate that fails has to
 * leave the export unwritten. The mode `redactor` replaces `@cmoniq/cmoniq-redactor` with a
 * throwing stub so the CLI failure path is verified without mutating the rule file of the family.
 */

/** The answer of the resolver: the place of the module and the short circuit. */
interface Resolution {
  readonly url: string
  readonly shortCircuit?: boolean
}

/** A module as a data URL, so the loader can hand it to Node without a file. */
function dataModule(source: string): string {
  return `data:text/javascript,${encodeURIComponent(source)}`
}

/** The redactor that fails: the export must not be written when it does not answer. */
const FAILING_REDACTOR = dataModule(
  "export function redactObject() { throw new Error('the redactor of the family failed') }",
)

/** The mode of the run, read from the environment of the test child process. */
function mode(): string {
  return process.env["TRACEHOUND_TEST_DOORS"] ?? ""
}

/** Intercepts `@cmoniq/cmoniq-redactor` when testing the redactor-failure path. */
export async function resolve(
  specifier: string,
  context: unknown,
  nextResolve: (specifier: string, context: unknown) => Promise<Resolution>,
): Promise<Resolution> {
  if (specifier === "@cmoniq/cmoniq-redactor" && mode() === "redactor") {
    return { url: FAILING_REDACTOR, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
