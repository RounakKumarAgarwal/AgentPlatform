import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

type Lock = { packages: Record<string, unknown>; lockfileVersion: number };
const original = JSON.parse(readFileSync(process.argv[2], "utf8")) as Lock;
const raw = readFileSync(process.argv[3], "utf8");
const resolved = JSON.parse(raw) as Lock;
assert.equal(original.lockfileVersion, resolved.lockfileVersion);
for (const key of Object.keys(original.packages)) {
  if (!(key in resolved.packages)) console.log("LOCK_DELTA " + JSON.stringify([key, null]));
}
for (const [key, value] of Object.entries(resolved.packages)) {
  if (JSON.stringify(original.packages[key]) !== JSON.stringify(value)) {
    console.log("LOCK_DELTA " + JSON.stringify([key, value]));
  }
}
console.log("LOCK_SHA256 " + createHash("sha256").update(raw).digest("hex"));
console.log("PACKAGE_JSON " + JSON.stringify(JSON.parse(readFileSync("package.json", "utf8"))));
