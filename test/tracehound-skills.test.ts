import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { test } from "node:test"
import {
  compileRizzplay,
  compileStandaloneSkills,
  loadRizzdeck,
  resolveRizzdeckContext,
  runRizzler,
  validateRizzdeck,
  type RizzlerIo,
} from "@cmoniq/cmoniq-rizzler"
import { idePluginSlot, resolveInterfaceModulePath } from "@cmoniq/cmoniq-ide-adapter"
import { checkTracehoundSkills, installTracehoundSkills, removeTracehoundSkills } from "../src/skills.js"

/** The root of the package: the test lives in `dist/test`, the package holds the deck. */
const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
/** The folder of the deck of tracehound. */
const DECK_FOLDER = join(PACKAGE_ROOT, "rizzdeck")
/** The folder that holds the compiled skills of the tool. */
const SKILLS_FOLDER = join(PACKAGE_ROOT, "skills")
/** The file that holds the compiled rizzplay of the tool. */
const RIZZPLAY_FILE = join(PACKAGE_ROOT, "rizzplay", "tracehound.json")

/** A collector of what the command line writes. */
interface Collector {
  readonly io: RizzlerIo
  readonly out: string[]
  readonly err: string[]
}

function collector(): Collector {
  const out: string[] = []
  const err: string[] = []
  return {
    io: {
      out: (text: string) => {
        out.push(text)
      },
      err: (text: string) => {
        err.push(text)
      },
    },
    out,
    err,
  }
}

test("the deck of tracehound holds together", () => {
  const deck = loadRizzdeck(DECK_FOLDER)
  validateRizzdeck(deck)
  assert.equal(deck.tool, "tracehound")
  assert.equal(deck.skills.length, 2)
  assert.equal(deck.skills[0]?.id, "use-tracehound")
  assert.equal(deck.skills[1]?.id, "install-tracehound")
})

test("the deck of tracehound names the rizzplay forms, the priority and the triggers", () => {
  const deck = loadRizzdeck(DECK_FOLDER)
  const rizzplay = deck.skills[0]?.rizzplay
  assert.ok(rizzplay, "the skill of the deck has a rizzplay")
  assert.equal(rizzplay.priority, "normal")
  assert.equal(rizzplay.always, false)
  assert.equal(rizzplay.forms.brief.length > 0, true)
  assert.equal(rizzplay.forms.nudge.length > 0, true)
  assert.deepEqual(rizzplay.triggers, [{ tools: ["tracehound"] }, { promptMatches: "tracehound|cmon-logging" }])
})

test("the compiled skill of the tool is the file the deck compiles", () => {
  const deck = loadRizzdeck(DECK_FOLDER)
  const context = resolveRizzdeckContext(deck, { configFiles: [], tools: {} })
  const compiled = compileStandaloneSkills(deck, context)
  assert.equal(compiled.length, 2)
  for (const skill of compiled) {
    const onDisk = readFileSync(join(SKILLS_FOLDER, skill.path), "utf8")
    assert.equal(onDisk, skill.content)
  }
})

test("the compiled rizzplay of the tool is the rizzplay the deck compiles", () => {
  const deck = loadRizzdeck(DECK_FOLDER)
  const context = resolveRizzdeckContext(deck, { configFiles: [], tools: {} })
  const rizzplay = compileRizzplay(deck, context)
  const onDisk = JSON.parse(readFileSync(RIZZPLAY_FILE, "utf8")) as Record<string, unknown>
  assert.equal(onDisk["tool"], "tracehound")
  assert.equal(onDisk["inputHash"], rizzplay.inputHash)
  const skills = onDisk["skills"] as { forms: Record<string, string>; priority: string }[]
  assert.equal(skills[0]?.forms.full, rizzplay.skills[0]?.forms.full)
  assert.equal(skills[0]?.forms.brief, rizzplay.skills[0]?.forms.brief)
  assert.equal(skills[0]?.forms.nudge, rizzplay.skills[0]?.forms.nudge)
  assert.equal(skills[0]?.priority, "normal")
})

test("the rizzplay of the tool names no path of the machine", () => {
  const text = readFileSync(RIZZPLAY_FILE, "utf8")
  assert.equal(text.includes(PACKAGE_ROOT), false)
  assert.equal(text.includes("/home/"), false)
})

test("rizzler compile --check finds no drift between the deck and the files of the tool", () => {
  const io = collector()
  const code = runRizzler(
    ["compile", DECK_FOLDER, "--skills", SKILLS_FOLDER, "--rizzplay", RIZZPLAY_FILE, "--check"],
    io.io,
  )
  assert.equal(code, 0, io.err.join("\n"))
  assert.match(io.out.join("\n"), /every file is in step/)
})

test("rizzler compile --check names the drift when a file of the tool is not the file of the deck", () => {
  const folder = mkdtempSync(join(tmpdir(), "tracehound-deck-"))
  try {
    const skills = join(folder, "skills")
    const rizzplay = join(folder, "tracehound.json")
    const io = collector()
    const code = runRizzler(["compile", DECK_FOLDER, "--skills", skills, "--rizzplay", rizzplay, "--check"], io.io)
    assert.equal(code, 1)
    assert.match(io.err.join("\n"), /missing/)

    runRizzler(["compile", DECK_FOLDER, "--skills", skills, "--rizzplay", rizzplay], collector().io)
    writeFileSync(join(skills, "use-tracehound", "SKILL.md"), "a file that is not the file of the deck\n")
    const second = collector()
    assert.equal(runRizzler(["compile", DECK_FOLDER, "--skills", skills, "--rizzplay", rizzplay, "--check"], second.io), 1)
    assert.match(second.err.join("\n"), /outdated/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

test("tracehound installs, checks and removes the skill through the rizzler", () => {
  const home = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") }
    const skillFile = join(home, ".config", "opencode", "skills", "use-tracehound", "SKILL.md")

    assert.equal(existsSync(skillFile), false)

    const installed = installTracehoundSkills({ ide: "opencode", env })
    assert.equal(installed.written.length, 2)
    assert.equal(installed.unchanged.length, 0)
    assert.equal(existsSync(skillFile), true)

    const checked = checkTracehoundSkills({ ide: "opencode", env })
    assert.equal(checked.upToDate, true)
    assert.equal(checked.missing.length, 0)
    assert.equal(checked.outdated.length, 0)
    assert.equal(checked.stale.length, 0)

    const again = installTracehoundSkills({ ide: "opencode", env })
    assert.equal(again.written.length, 0)
    assert.equal(again.unchanged.length, 2)

    const removed = removeTracehoundSkills({ ide: "opencode", env })
    assert.equal(removed.removed.length, 2)
    assert.equal(existsSync(skillFile), false)

    const after = checkTracehoundSkills({ ide: "opencode", env })
    assert.equal(after.upToDate, false)
    assert.equal(after.missing.length, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("tracehound writes its skill into the skill area of Codex", () => {
  const home = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") }
    // Codex reads the skills of the user from ~/.agents/skills, not from a folder under ~/.codex.
    const skillFile = join(home, ".agents", "skills", "use-tracehound", "SKILL.md")

    assert.equal(existsSync(skillFile), false)

    const installed = installTracehoundSkills({ ide: "codex", env })
    assert.equal(installed.written.length, 2)
    assert.equal(existsSync(skillFile), true)

    const checked = checkTracehoundSkills({ ide: "codex", env })
    assert.equal(checked.upToDate, true)

    const again = installTracehoundSkills({ ide: "codex", env })
    assert.equal(again.written.length, 0)
    assert.equal(again.unchanged.length, 2)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("the skill that is installed is the skill the tool ships", () => {
  const home = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") }
    installTracehoundSkills({ ide: "opencode", env })
    const installed = readFileSync(join(home, ".config", "opencode", "skills", "use-tracehound", "SKILL.md"), "utf8")
    assert.equal(installed, readFileSync(join(SKILLS_FOLDER, "use-tracehound", "SKILL.md"), "utf8"))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("a dry run of the installation writes nothing", () => {
  const home = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") }
    const skillFile = join(home, ".config", "opencode", "skills", "use-tracehound", "SKILL.md")
    const report = installTracehoundSkills({ ide: "opencode", env, dryRun: true })
    assert.equal(report.written.length, 2)
    assert.equal(existsSync(skillFile), false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("the skills of tracehound stay out of an IDE that rizzstructions serves", () => {
  const home = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      CMONIQ_TOOLS_FILE: join(home, ".config", "cmoniq", "cmoniq-tools.json"),
    }
    const skillFile = join(home, ".config", "opencode", "skills", "use-tracehound", "SKILL.md")

    // The registry names rizzstructions as the governor of the skills of tracehound.
    mkdirSync(dirname(env.CMONIQ_TOOLS_FILE!), { recursive: true })
    writeFileSync(
      env.CMONIQ_TOOLS_FILE!,
      JSON.stringify({
        version: 1,
        tools: {
          rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
          tracehound: { governedBy: "rizzstructions" },
        },
      }),
    )
    // The plugin of the interface - and with it rizzstructions - is in OpenCode.
    for (const file of idePluginSlot("opencode", resolveInterfaceModulePath(), env).files) {
      mkdirSync(dirname(file.path), { recursive: true })
      writeFileSync(file.path, file.content, "utf8")
    }

    const report = installTracehoundSkills({ ide: "opencode", env })

    assert.equal(report.written.length, 0, "rizzstructions delivers the skills of tracehound")
    assert.equal(existsSync(skillFile), false, "tracehound writes no skill file into the IDE of rizzstructions")
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test("the removal takes only the skill of tracehound and leaves the other skills alone", () => {
  const home = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = { HOME: home, XDG_CONFIG_HOME: join(home, ".config") }
    const other = join(home, ".config", "opencode", "skills", "use-something-else", "SKILL.md")
    mkdirSync(dirname(other), { recursive: true })
    writeFileSync(other, "# the skill of another tool\n")
    installTracehoundSkills({ ide: "opencode", env })
    removeTracehoundSkills({ ide: "opencode", env })
    assert.equal(existsSync(other), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
