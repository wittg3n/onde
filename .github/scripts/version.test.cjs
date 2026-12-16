const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "onde-version-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "src-tauri"));
  for (const name of ["package.json", "package-lock.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
    fs.copyFileSync(path.join(__dirname, "../..", name), path.join(dir, name));
  }
  return dir;
}

test("all manifests and lockfiles move together and tags must match", async t => {
  const { version } = await import("./version.mjs");
  const dir = fixture(t);
  const [major, minor, patch] = version(dir).split(".").map(Number);
  const deps = () => Object.entries(JSON.parse(fs.readFileSync(path.join(dir, "package-lock.json"))).packages).filter(([name]) => name);
  const before = deps();
  assert.equal(version(dir, "patch"), [major, minor, patch + 1].join("."));
  assert.equal(version(dir, "minor"), [major, minor + 1, 0].join("."));
  assert.equal(version(dir, "major"), [major + 1, 0, 0].join("."));
  const current = version(dir);
  version(dir, "check", "v" + current);
  assert.throws(() => version(dir, "check", current), /Expected tag/);
  assert.throws(() => version(dir, "check", "v" + current + "-invalid"), /Expected tag/);
  assert.deepEqual(deps(), before);
});

test("drift stops a bump before any manifest changes", async t => {
  const { version } = await import("./version.mjs");
  const dir = fixture(t);
  const pkg = path.join(dir, "package.json");
  const original = fs.readFileSync(pkg, "utf8");
  const lock = path.join(dir, "src-tauri/Cargo.lock");
  fs.writeFileSync(lock, fs.readFileSync(lock, "utf8").replace(/name = "onde"\s*version = "[^"]+"/, 'name = "onde"\nversion = "0.0.0"'));
  assert.throws(() => version(dir, "patch"), /Cargo.lock/);
  assert.equal(fs.readFileSync(pkg, "utf8"), original);
});
