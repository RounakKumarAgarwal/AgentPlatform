import { readFileSync } from "node:fs";

type Lock = { packages: Record<string, unknown>; [key: string]: unknown };
const [originalPath, resolvedPath] = process.argv.slice(2);
const original = JSON.parse(readFileSync(originalPath, "utf8")) as Lock;
const resolved = JSON.parse(readFileSync(resolvedPath, "utf8")) as Lock;
for (const [path, entry] of Object.entries(resolved.packages)) {
  if (JSON.stringify(entry) !== JSON.stringify(original.packages[path])) {
    console.log("LOCK_DELTA " + JSON.stringify({ path, entry }));
  }
}
for (const path of Object.keys(original.packages)) {
  if (!(path in resolved.packages)) {
    console.log("LOCK_DELETE " + JSON.stringify(path));
  }
}
console.log("LOCK_META " + JSON.stringify(Object.fromEntries(
  Object.entries(resolved).filter(([key]) => key !== "packages"),
)));
console.log("LOCK_TOTAL " + Object.keys(resolved.packages).length);
