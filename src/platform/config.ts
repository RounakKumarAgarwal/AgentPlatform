import { z } from "zod";

const safeInteger = z.number().int().max(2147483647);
const endpoint = z.string().url().superRefine((value, ctx) => {
  const url = new URL(value);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    ctx.addIssue({ code: "custom", message: "Invalid AI endpoint" });
  }
});
export const aiConfigSchema = z
  .object({
    base_url: endpoint,
    model: z.string().trim().min(1).optional(),
    api_key: z.string().min(1).optional(),
  })
  .strict();

export type AiConfig = Readonly<z.infer<typeof aiConfigSchema>>;

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (!value?.trim()) throw new Error("Missing required configuration: " + key);
  return value;
}

function integerSetting(env: NodeJS.ProcessEnv, key: string, minimum: number): number {
  const value = required(env, key);
  if (!/^\d+$/.test(value)) throw new Error("Invalid configuration: " + key);
  const parsed = safeInteger.min(minimum).safeParse(Number(value));
  if (!parsed.success) throw new Error("Invalid configuration: " + key);
  return parsed.data;
}

// Do not attach the parsing error as a cause: malformed JSON can contain credentials.
export function parseAiConfig(value: unknown): AiConfig {
  const result = aiConfigSchema.safeParse(value);
  if (!result.success) throw new Error("Invalid AI configuration");
  return Object.freeze(result.data);
}

export function readDeploymentConfig(env: NodeJS.ProcessEnv) {
  const raw = required(env, "CHATBOT_AI_CONFIG");
  let ai: AiConfig;
  try {
    ai = parseAiConfig(JSON.parse(raw));
  } catch {
    throw new Error("Invalid CHATBOT_AI_CONFIG");
  }
  return Object.freeze({
    context: required(env, "CHATBOT_CONTEXT"),
    maxActiveSchedules: integerSetting(env, "CHATBOT_MAX_ACTIVE_SCHEDULES", 1),
    maxTotalActiveSchedules: integerSetting(env, "CHATBOT_MAX_TOTAL_ACTIVE_SCHEDULES", 1),
    minScheduleIntervalSeconds: integerSetting(env, "CHATBOT_MIN_SCHEDULE_INTERVAL_SECONDS", 0),
    ai,
  });
}

// Null means an explicitly absent override. Invalid saved overrides are errors,
// not permission to fall back to a different endpoint.
export function selectAiConfig(shared: AiConfig, override: unknown | null): AiConfig {
  return override === null ? shared : parseAiConfig(override);
}
