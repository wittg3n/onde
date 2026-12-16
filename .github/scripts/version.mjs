import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const files = [
  ["package.json", /^(  "version": ")([^"]+)"/m],
  ["package-lock.json", /^(  "version": ")([^"]+)"/m],
  ["package-lock.json", /("":\s*\{\s*"name": "onde",\s*"version": ")([^"]+)"/],
  ["src-tauri/tauri.conf.json", /^(  "version": ")([^"]+)"/m],
  ["src-tauri/Cargo.toml", /(\[package\]\s*name = "onde"\s*version = ")([^"]+)"/],
  ["src-tauri/Cargo.lock", /(\[\[package\]\]\s*name = "onde"\s*version = ")([^"]+)"/],
];

export function version(root, command = "check", tag) {
  const sources = new Map();
  let current;
  for (const [file, pattern] of files) {
    const source = sources.get(file) ?? readFileSync(resolve(root, file), "utf8");
    sources.set(file, source);
    const value = source.match(pattern)?.[2];
    if (!value || !semver.test(value)) throw new Error("Missing or invalid version in " + file);
    current ??= value;
    if (value !== current) throw new Error(file + " has " + value + ", expected " + current);
  }
  if (command === "check") {
    if (tag !== undefined && tag !== "v" + current) throw new Error("Expected tag v" + current);
    return current;
  }
  const index = ["major", "minor", "patch"].indexOf(command);
  if (index < 0 || tag !== undefined) throw new Error("Use check [vX.Y.Z], major, minor or patch");
  const parts = current.split(".").map(Number);
  parts[index]++;
  parts.fill(0, index + 1);
  if (parts[0] > 255 || parts[1] > 255 || parts[2] > 65535) throw new Error("Version exceeds Windows Installer limits");
  const next = parts.join(".");
  // Check every source before writing. Leave all dependency versions and formatting intact.
  for (const [file, pattern] of files) {
    sources.set(file, sources.get(file).replace(pattern, (_, prefix) => prefix + next + '"'));
  }
  for (const [file, source] of sources) writeFileSync(resolve(root, file), source);
  return next;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("onde v" + version(process.cwd(), ...process.argv.slice(2)));
}
