// Deployment-wide settings from environment variables (spec §7.3).
// Per-bot settings (mention, attachments, ...) live in the database instead.
// Everything is read lazily because eve also loads these modules at build time.
import { z } from "zod";

const aiConfigSchema = z.object({
  base_url: z.string().url(),
  model: z.string().optional(),
  api_key: z.string().optional(),
});
export type AiConfig = z.infer<typeof aiConfigSchema>;

/** CHATBOT_AI_CONFIG: one OpenAI-compatible endpoint as JSON. */
export function aiConfig(): AiConfig {
  const raw = process.env.CHATBOT_AI_CONFIG;
  if (!raw) throw new Error("CHATBOT_AI_CONFIG is required (JSON with base_url, optional model and api_key)");
  return aiConfigSchema.parse(JSON.parse(raw));
}

/** Model context size in tokens; eve needs it to know when to compact. */
export function modelContextWindow(): number {
  const n = Number(process.env.CHATBOT_MODEL_CONTEXT_WINDOW ?? 128_000);
  if (!Number.isInteger(n) || n < 4_000) throw new Error("CHATBOT_MODEL_CONTEXT_WINDOW must be an integer >= 4000");
  return n;
}

/** CHATBOT_CONTEXT: extra system text for every bot. Required, may be empty. */
export function chatbotContext(): string {
  const v = process.env.CHATBOT_CONTEXT;
  if (v === undefined) throw new Error("CHATBOT_CONTEXT is required (non-secret text; may be empty)");
  return v;
}

export function databaseUrl(): string {
  const v = process.env.DATABASE_URL;
  if (!v) throw new Error("DATABASE_URL is required");
  return v;
}

/** The address people open in the browser, e.g. http://localhost:8080. */
export function publicUrl(): string {
  return (process.env.PUBLIC_URL || "http://localhost:8080").replace(/\/$/, "");
}

/** Platform administrators, by email (deployment setting). */
export function platformAdminEmails(): Set<string> {
  return new Set((process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
}
