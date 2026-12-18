const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("plugin.toml declares the Psychoscript window half and RPC capability", () => {
  const toml = read("gui/plugin.toml");
  assert.match(toml, /^id = "opencode-go-switcher"$/m);
  assert.match(toml, /^name = /m);
  assert.match(toml, /^version = "0\.2\.0"$/m);
  assert.match(toml, /^contract = "1\.\d+"$/m);
  assert.match(toml, /^capabilities = \["server-write"\]$/m);
});

test("plugin folder files exist and icons are currentColor SVGs", () => {
  for (const file of [
    "gui/init.js",
    "gui/format.js",
    "gui/locales/en.json",
    "gui/locales/zh.json",
    "gui/icons/switcher.svg",
    "gui/icons/refresh.svg",
    "gui/icons/settings.svg",
    "gui/icons/warning.svg",
    "gui/icons/error.svg",
  ]) {
    assert.ok(fs.existsSync(path.join(root, file)), `missing ${file}`);
  }
  for (const icon of ["switcher", "refresh", "settings", "warning", "error"]) {
    const svg = read(`gui/icons/${icon}.svg`);
    assert.match(svg, /^<svg[\s>]/, icon);
    assert.match(svg, /currentColor/, icon);
  }
});

test("window half is CommonJS Psychoscript registering pills, settings page and commands", () => {
  const init = read("gui/init.js");
  assert.ok(init.includes('require("@opencode/plugin")'));
  assert.ok(init.includes('require("@opencode/ui")'));
  assert.ok(init.includes("plugin.defineWindow"));
  assert.ok(init.includes("AddComposerPill"));
  assert.ok(init.includes("AddSettingsPage"));
  assert.ok(init.includes("AddCommand"));
  assert.ok(init.includes("RpcAsync"));
  assert.doesNotMatch(init, /^\s*(import|export)\s/m);
  const formatSource = read("gui/format.js");
  assert.doesNotMatch(formatSource, /^\s*(import|export)\s/m);
});

test("window half never reads token fields", () => {
  const sources = read("gui/init.js") + "\n" + read("gui/format.js");
  assert.doesNotMatch(sources, /\.access\b/);
  assert.doesNotMatch(sources, /\.metadata\b/);
  assert.doesNotMatch(sources, /refreshToken/i);
});

test("window-half JavaScript parses as scripts", () => {
  for (const file of ["gui/init.js", "gui/format.js"]) {
    const result = spawnSync(process.execPath, ["--check", path.join(root, file)], { encoding: "utf8" });
    assert.equal(result.status, 0, `${file}: ${result.stderr}`);
  }
});
