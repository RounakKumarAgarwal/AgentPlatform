import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  decryptSecret,
  encryptSecret,
  loadVaultKey,
  parseSecretAssignments,
} from "../src/platform/secret-crypto.ts";

test("multiline assignments preserve values and reject ambiguous input", () => {
  assert.deepEqual([...parseSecretAssignments("KEY=a=b\r\nOTHER= value ")], [
    ["KEY", "a=b"],
    ["OTHER", " value "],
  ]);
  for (const invalid of ["", "KEY", "KEY=", "KEY=x\nKEY=y", "NOT-KEY=x"]) {
    assert.throws(() => parseSecretAssignments(invalid));
  }
});

test("vault encryption binds ciphertext to tenant, bot and secret name", () => {
  const key = loadVaultKey(randomBytes(32).toString("base64"));
  const scope = { tenantId: randomUUID(), botId: randomUUID() };
  const value = "CI-only-sensitive-value";
  const encrypted = encryptSecret(key, scope, "TOKEN", value);
  const again = encryptSecret(key, scope, "TOKEN", value);
  assert.notEqual(encrypted.nonce, again.nonce);
  assert.notEqual(encrypted.ciphertext, again.ciphertext);
  assert.ok(!JSON.stringify(encrypted).includes(value));
  assert.equal(decryptSecret(key, scope, "TOKEN", encrypted), value);
  assert.throws(() => decryptSecret(key, { ...scope, tenantId: randomUUID() }, "TOKEN", encrypted));
  assert.throws(() => decryptSecret(key, { ...scope, botId: randomUUID() }, "TOKEN", encrypted));
  assert.throws(() => decryptSecret(key, scope, "OTHER", encrypted));
  assert.throws(() => decryptSecret(randomBytes(32), scope, "TOKEN", encrypted));
  assert.throws(() =>
    decryptSecret(key, scope, "TOKEN", {
      ...encrypted,
      tag: randomBytes(16).toString("base64"),
    }),
  );
  assert.throws(() => loadVaultKey(undefined));
  assert.throws(() => loadVaultKey("invalid"));
});
