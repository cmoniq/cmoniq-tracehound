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
  readStoredRizzplay,
  resolveRizzdeckContext,
  rizzplayPath,
  runRizzler,
  validateRizzdeck,
  type RizzlerIo,
} from "@cmoniq/cmoniq-rizzler"
import { cmoniqToolsPath, readCmoniqToolsRegistry } from "@cmoniq/cmoniq-config"
import { idePluginSlot, isolatedIdeEnv, resolveInterfaceModulePath, skillAreaDir } from "@cmoniq/cmoniq-ide-adapter"
import {
  checkTracehoundSkills,
  installTracehoundSkills,
  removeTracehoundSkills,
  renderSkillCheck,
  renderSkillInstall,
} from "../src/skills.js"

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
  assert.deepEqual(rizzplay.triggers, [
    { promptMatches: "tracehound|cmon-logging" },
    { pathContains: ["cmon-logging"] },
    { commandMatches: "\\b(?:cat|tail|head|less|sed|awk)\\b[^|;&]*cmon-logging" },
  ])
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

test("the skills of tracehound stay out of an IDE that rizzstructions serves and use the rizzplay store", () => {
  const root = mkdtempSync(join(tmpdir(), "tracehound-skills-"))
  try {
    const env: NodeJS.ProcessEnv = isolatedIdeEnv(root)
    const registryPath = cmoniqToolsPath(env)
    const skillFile = join(skillAreaDir("opencode", env), "use-tracehound", "SKILL.md")
    const storedRizzplay = rizzplayPath(env, "tracehound", "any")

    // The registry names rizzstructions as the governor of the skills of tracehound.
    mkdirSync(dirname(registryPath), { recursive: true })
    writeFileSync(
      registryPath,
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

    // Dry-run install writes neither IDE skill files nor the rizzplay store file.
    const dryInstall = installTracehoundSkills({ ide: "opencode", env, dryRun: true })
    assert.equal(dryInstall.written.length, 0)
    assert.equal(existsSync(skillFile), false)
    assert.equal(existsSync(storedRizzplay), false)

    // Real install writes the compiled rizzplay into the rizzplay store and keeps OpenCode's skill folder empty.
    const report = installTracehoundSkills({ ide: "opencode", env })
    assert.equal(report.written.length, 0, "rizzstructions delivers the skills of tracehound")
    assert.deepEqual(report.rizzplays, [storedRizzplay])
    assert.match(renderSkillInstall(report), new RegExp(`rizzplay: ${storedRizzplay.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))
    assert.equal(existsSync(skillFile), false, "tracehound writes no skill file into the IDE of rizzstructions")
    assert.equal(existsSync(storedRizzplay), true, "tracehound writes its rizzplay into the rizzplay store")

    const stored = readStoredRizzplay(storedRizzplay)
    assert.ok(stored, "the stored rizzplay parses cleanly")
    assert.equal(stored.tool, "tracehound")
    assert.equal(stored.surface, "any")
    assert.deepEqual(
      stored.rizzplay.skills.map((skill) => skill.id),
      ["use-tracehound", "install-tracehound"],
    )
    const entryAfterInstall = readCmoniqToolsRegistry(registryPath).tools["tracehound"]
    assert.deepEqual(entryAfterInstall?.rizzplays, [storedRizzplay])

    // Check passes when the rizzplay store file matches the deck and no leftover skill sits in OpenCode.
    const checkOk = checkTracehoundSkills({ ide: "opencode", env })
    assert.equal(checkOk.upToDate, true)
    assert.deepEqual(checkOk.rizzplays, [])
    assert.deepEqual(checkOk.leftOver, [])

    // Check catches an outdated rizzplay in the rizzplay store and names the path in both report and text.
    writeFileSync(storedRizzplay, JSON.stringify({ ...stored, inputHash: "stale-hash" }), "utf8")
    const checkOutdated = checkTracehoundSkills({ ide: "opencode", env })
    assert.equal(checkOutdated.upToDate, false)
    assert.deepEqual(checkOutdated.rizzplays, [{ path: storedRizzplay, state: "outdated" }])
    assert.match(renderSkillCheck(checkOutdated), new RegExp(`rizzplay outdated: ${storedRizzplay.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))

    // Check catches a missing rizzplay in the rizzplay store and names the path in both report and text.
    rmSync(storedRizzplay, { force: true })
    const checkMissing = checkTracehoundSkills({ ide: "opencode", env })
    assert.equal(checkMissing.upToDate, false)
    assert.deepEqual(checkMissing.rizzplays, [{ path: storedRizzplay, state: "missing" }])
    assert.match(renderSkillCheck(checkMissing), new RegExp(`rizzplay missing: ${storedRizzplay.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))

    // Re-install restores the rizzplay; a leftover skill file in OpenCode causes check to fail and name the path.
    installTracehoundSkills({ ide: "opencode", env })
    assert.equal(checkTracehoundSkills({ ide: "opencode", env }).upToDate, true)
    mkdirSync(dirname(skillFile), { recursive: true })
    writeFileSync(skillFile, "# leftover skill file\n", "utf8")
    const checkLeftOver = checkTracehoundSkills({ ide: "opencode", env })
    assert.equal(checkLeftOver.upToDate, false)
    assert.deepEqual(checkLeftOver.leftOver, [skillFile])
    assert.match(renderSkillCheck(checkLeftOver), new RegExp(`leftover: ${skillFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))
    rmSync(skillFile, { force: true })
    assert.equal(checkTracehoundSkills({ ide: "opencode", env }).upToDate, true)

    // Dry-run remove reports the rizzplay store file without deleting it.
    const dryRemove = removeTracehoundSkills({ ide: "opencode", env, dryRun: true })
    assert.ok(dryRemove.removed.includes(storedRizzplay))
    assert.equal(existsSync(storedRizzplay), true)

    // Real remove deletes the rizzplay from the rizzplay store and clears its registry record.
    const removed = removeTracehoundSkills({ ide: "opencode", env })
    assert.ok(removed.removed.includes(storedRizzplay))
    assert.equal(existsSync(storedRizzplay), false)
    const entryAfterRemove = readCmoniqToolsRegistry(registryPath).tools["tracehound"]
    assert.equal(entryAfterRemove?.rizzplays, undefined)
    assert.equal(checkTracehoundSkills({ ide: "opencode", env }).upToDate, false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("tracehound installs, checks, and removes both the rizzplay store file and compiled skill files across mixed IDEs", () => {
  const root = mkdtempSync(join(tmpdir(), "tracehound-skills-mixed-"))
  try {
    const env: NodeJS.ProcessEnv = isolatedIdeEnv(root)
    const registryPath = cmoniqToolsPath(env)
    const opencodeSkill = join(skillAreaDir("opencode", env), "use-tracehound", "SKILL.md")
    const claudeSkillsDir = skillAreaDir("claude-code", env)
    const claudeUseSkill = join(claudeSkillsDir, "use-tracehound", "SKILL.md")
    const claudeInstallSkill = join(claudeSkillsDir, "install-tracehound", "SKILL.md")
    const unrelatedClaudeSkill = join(claudeSkillsDir, "custom-skill", "SKILL.md")
    const storedRizzplay = rizzplayPath(env, "tracehound", "any")

    // Both OpenCode (with rizzstructions plugin) and Claude Code (without rizzstructions plugin) exist.
    mkdirSync(dirname(registryPath), { recursive: true })
    writeFileSync(
      registryPath,
      JSON.stringify({
        version: 1,
        tools: {
          rizzstructions: { package: "@cmoniq/cmoniq-rizzstructions" },
          tracehound: { governedBy: "rizzstructions" },
        },
      }),
    )
    for (const file of idePluginSlot("opencode", resolveInterfaceModulePath(), env).files) {
      mkdirSync(dirname(file.path), { recursive: true })
      writeFileSync(file.path, file.content, "utf8")
    }
    mkdirSync(join(env.HOME!, ".claude", "plugins"), { recursive: true })
    mkdirSync(dirname(unrelatedClaudeSkill), { recursive: true })
    writeFileSync(unrelatedClaudeSkill, "# unrelated developer skill\n", "utf8")

    const installed = installTracehoundSkills({ env })
    assert.deepEqual(installed.written.slice().sort(), [claudeInstallSkill, claudeUseSkill].sort())
    assert.equal(existsSync(opencodeSkill), false)
    assert.equal(existsSync(claudeUseSkill), true)
    assert.equal(existsSync(claudeInstallSkill), true)
    assert.equal(existsSync(storedRizzplay), true)

    assert.equal(checkTracehoundSkills({ env }).upToDate, true)

    // Deleting the rizzplay store file fails check even while Claude Code's compiled skill files stay intact.
    rmSync(storedRizzplay, { force: true })
    assert.equal(checkTracehoundSkills({ env }).upToDate, false)

    // Re-install restores the rizzplay store file and brings the machine back in step.
    installTracehoundSkills({ env })
    assert.equal(existsSync(storedRizzplay), true)
    assert.equal(checkTracehoundSkills({ env }).upToDate, true)

    // Remove deletes both Claude Code skill files and the rizzplay store file, leaving unrelated skills untouched.
    const removed = removeTracehoundSkills({ env })
    assert.deepEqual(removed.removed.slice().sort(), [claudeInstallSkill, claudeUseSkill, storedRizzplay].sort())
    assert.equal(existsSync(claudeUseSkill), false)
    assert.equal(existsSync(claudeInstallSkill), false)
    assert.equal(existsSync(storedRizzplay), false)
    assert.equal(existsSync(unrelatedClaudeSkill), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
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
