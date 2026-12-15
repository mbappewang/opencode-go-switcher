import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const gui = readFileSync(join(root, "src/gui.tsx"), "utf8")
const guiDirFiles = ["src/gui/pills.tsx", "src/gui/settings.tsx", "src/gui/panels.tsx"]
const extra = guiDirFiles.map((f) => join(root, f)).flatMap((p) => { try { return [readFileSync(p, "utf8")] } catch { return [] } })
const sources = [gui, ...extra].join("\n")

test("gui registers composer pills, settings page and commands through host APIs", () => {
  assert.match(sources, /ComposerPill/)
  assert.match(sources, /SettingsPage/)
  assert.match(sources, /Command/)
  assert.match(sources, /ctx\.icons\.switcher/)
  assert.match(sources, /ctx\.t\(/)
})

test("gui source never reads token fields from RPC data", () => {
  assert.doesNotMatch(sources, /\.access\b/)
  assert.doesNotMatch(sources, /\.metadata\b/)
  assert.doesNotMatch(sources, /refreshToken/i)
})
