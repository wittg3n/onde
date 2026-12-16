import { execFileSync } from "node:child_process";

// Check names only. Never print file contents, even on a failed public build.
const paths = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
const privateFile = /^(?:\.env(?:\..*)?|podcast-index\.json|.*\.(?:dpapi(?:\.tmp)?|pem|key|pfx|p12|jks|keystore|log|dmp|(?:db|sqlite3?)(?:-wal|-shm|-journal)?))$/i;
const localFolder = /(^|\/)(?:downloads|secrets|node_modules|\.playwright-mcp|logs)\//i;
const forbidden = paths.filter(path => {
  const name = path.split("/").at(-1);
  return localFolder.test(path) || /^(?:dist|target|src-tauri\/target)\//.test(path)
    || (privateFile.test(name) && !/^\.env(?:\..+)?\.example$/.test(name));
});
if (forbidden.length) {
  console.error("Remove local data or build outputs from the Git index:");
  for (const path of forbidden) console.error(JSON.stringify(path));
  process.exitCode = 1;
}
