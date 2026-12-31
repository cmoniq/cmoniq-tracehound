#!/usr/bin/env node
/**
 * Build the packages that tracehound needs, when they are not built yet.
 *
 * The packages of the family are workspaces of the npm workspaces root of the repository, so they
 * are linked into the node_modules of that root. The build of tracehound needs the build of the
 * rizzler (the compiler of the deck) and of the ide-adapter (the skill folders of the IDEs), so
 * this script builds the ones that are missing and leaves the ones that are there alone.
 */
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
/** The packages tracehound is built on, in the order they are built. */
const PACKAGES = ["@cmoniq/cmoniq-rizzler", "@cmoniq/cmoniq-ide-adapter"]

/**
 * The root of the npm workspaces: the folder whose package.json names the workspaces.
 *
 * @param {string} from the folder the search starts in
 * @returns {string | undefined} the root of the workspaces, or nothing when there is none
 */
function workspacesRoot(from) {
  let folder = from
  for (;;) {
    const manifest = join(folder, "package.json")
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, "utf8"))
      if (parsed.workspaces !== undefined) return folder
    }
    const parent = dirname(folder)
    if (parent === folder) return undefined
    folder = parent
  }
}

/** Run a command and stop the script when the command fails. */
function run(command, args, cwd, what) {
  // connection: outside — the build of the packages
  const result = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (result.status !== 0) {
    console.error(`ERROR: ${what} failed.`)
    process.exit(result.status ?? 1)
  }
}

const WORKSPACES = workspacesRoot(ROOT)
if (WORKSPACES === undefined) {
  const missing = PACKAGES.filter(
    (name) => !existsSync(join(ROOT, "node_modules", ...name.split("/"), "dist", "src", "index.js")),
  )
  if (missing.length === 0) process.exit(0)
  console.error(
    `ERROR: ${ROOT} is not a workspace of an npm workspaces root, and required packages are missing: ${missing.join(", ")}.`,
  )
  console.error("  Run: npm install in the package directory (standalone) or in the root of the repository (monorepo)")
  process.exit(1)
}

if (!existsSync(join(WORKSPACES, "node_modules"))) {
  run("npm", ["ci", "--no-audit", "--no-fund"], WORKSPACES, "the install of the workspaces")
}

for (const name of PACKAGES) {
  const folder = join(WORKSPACES, "node_modules", ...name.split("/"))
  if (!existsSync(folder)) {
    console.error(`ERROR: the package ${name} is not linked into ${WORKSPACES}.`)
    console.error(`  Run: npm install in ${WORKSPACES}`)
    process.exit(1)
  }
  if (existsSync(join(folder, "dist", "src", "index.js"))) continue
  run("npm", ["run", "build"], folder, `the build of ${name}`)
}
