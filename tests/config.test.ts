import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { parseAiConfig, readDeploymentConfig, selectAiConfig } from "../src/platform/config.ts";

const env = {
  CHATBOT_CONTEXT: "CI system instruction",
  CHATBOT_MAX_ACTIVE_SCHEDULES: "5",
  CHATBOT_MAX_TOTAL_ACTIVE_SCHEDULES: "50",
  CHATBOT_MIN_SCHEDULE_INTERVAL_SECONDS: "0",
  CHATBOT_AI_CONFIG: JSON.stringify({ base_url: "https://model.example.invalid/v1" }),
};

test("requires explicit deployment settings and preserves optional AI fields", () => {
  const config = readDeploymentConfig(env);
  assert.equal(config.context, env.CHATBOT_CONTEXT);
  assert.equal(config.minScheduleIntervalSeconds, 0);
  assert.deepEqual(config.ai, { base_url: "https://model.example.invalid/v1" });
  for (const key of Object.keys(env)) {
    assert.throws(() => readDeploymentConfig({ ...env, [key]: undefined }));
  }
  assert.throws(() => readDeploymentConfig({ ...env, CHATBOT_MAX_ACTIVE_SCHEDULES: "0" }));
  assert.throws(() => readDeploymentConfig({ ...env, CHATBOT_MAX_TOTAL_ACTIVE_SCHEDULES: "1.5" }));
});

test("AI override never silently falls back after an invalid configuration", () => {
  const shared = parseAiConfig({ base_url: "https://shared.example.invalid/v1" });
  const override = { base_url: "https://custom.example.invalid/v1", model: "test-model" };
  assert.equal(selectAiConfig(shared, null), shared);
  assert.deepEqual(selectAiConfig(shared, override), override);
  assert.throws(() => selectAiConfig(shared, { model: "missing-endpoint" }));
  assert.throws(() => parseAiConfig({ base_url: "https://user:secret@example.invalid" }));
  assert.throws(() => parseAiConfig({ base_url: "file:///tmp/model" }));
  assert.throws(() => parseAiConfig({ base_url: "https://example.invalid", provider: "other" }));
});

test("AI configuration errors never include the supplied secret", () => {
  const sensitive = "test-secret-do-not-echo";
  assert.throws(
    () => readDeploymentConfig({ ...env, CHATBOT_AI_CONFIG: sensitive }),
    (error: unknown) =>
      error instanceof Error &&
      error.message === "Invalid CHATBOT_AI_CONFIG" &&
      !error.message.includes(sensitive),
  );
});
