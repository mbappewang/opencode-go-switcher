import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (p: string) => readFileSync(join(root, p), "utf8")

test("package manifest declares server, rpc and Psychoscript GUI entries", () => {
  const pkg = JSON.parse(read("package.json"))
  assert.equal(pkg.name, "opencode-go-switcher")
  assert.equal(pkg.type, "module")
  assert.equal(pkg.exports["."], "./src/index.ts")
  assert.equal(pkg.exports["./rpc"], "./src/rpc.ts")
  assert.equal(pkg.exports["./gui-experimental"], "./gui/plugin.toml")
  assert.ok(pkg.scripts.test && pkg.scripts.typecheck)
  assert.equal(pkg.dependencies?.["@opencode/plugin"], undefined)
  assert.ok(pkg.files.includes("gui"))
})

test("required plugin source and GUI files exist", () => {
  for (const file of [
    "tsconfig.json",
    "src/index.ts",
    "src/rpc.ts",
    "gui/plugin.toml",
    "gui/init.js",
    "gui/format.js",
    "gui/locales/en.json",
    "gui/locales/zh.json",
    "gui/icons/switcher.svg",
    "README.md",
    "LICENSE",
  ]) {
    assert.ok(existsSync(join(root, file)), `missing ${file}`)
  }
  assert.match(read("gui/icons/switcher.svg"), /^<svg[\s>]/)
  assert.match(read("gui/icons/switcher.svg"), /currentColor/)
})

test("rpc contract exports the Switcher definition", async () => {
  const mod = await import("./rpc.ts")
  assert.ok(mod.Switcher)
  const source = read("src/rpc.ts")
  for (const name of ["status", "switchAccount", "refresh"]) assert.match(source, new RegExp(`${name}\\s*:`))
  assert.match(source, /id:\s*["']opencode-go-switcher["']/)
  assert.match(source, /changed\s*:/)
})
