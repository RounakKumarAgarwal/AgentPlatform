// Reads .env for scripts/k8s-up.sh (plain Node, no dependencies).
//   node scripts/k8s-env.mjs get KEY   -> prints one value (empty if unset)
//   node scripts/k8s-env.mjs manifests -> prints the ConfigMap + Secret for the cluster as JSON
// Secrets go into a Kubernetes Secret, everything else into a ConfigMap. Neither is stored in Git.
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const env = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {};
const [mode, key] = process.argv.slice(2);

if (mode === "get") {
  process.stdout.write(env[key] ?? "");
  process.exit(0);
}

// Set inside the cluster instead (database from CloudNativePG, in-cluster URLs) or only used by the script.
const skip = (k) => k === "DATABASE_URL" || k === "EVE_DISCORD_WEBHOOK_URL" || k.startsWith("GITOPS_");
// The platform ships no messaging credentials: tenants connect their own Discord apps and WhatsApp
// numbers in the dashboard. Old .env files may still have these; they never reach the cluster.
const messagingCredential = (k) => /^(DISCORD_(BOT_TOKEN|APPLICATION_ID|PUBLIC_KEY)|WHATSAPP_(PHONE_NUMBER_ID|ACCESS_TOKEN|APP_SECRET|VERIFY_TOKEN))$/.test(k) || k.startsWith("BOOTSTRAP_");
const secret = (k) => k === "CHATBOT_AI_CONFIG" || /TOKEN|SECRET|PASSWORD|API_KEY|VAULT_KEY|PRIVATE/.test(k);

const config = {};
const secrets = {};
for (const [k, v] of Object.entries(env)) {
  if (skip(k)) continue;
  if (messagingCredential(k)) {
    if (v) console.error(`Ignoring ${k} from .env: tenants add their own accounts in the dashboard`);
    continue;
  }
  (secret(k) ? secrets : config)[k] = v;
}
if (!secrets.CHATBOT_AI_CONFIG) throw new Error("CHATBOT_AI_CONFIG is missing from .env");
for (const required of ["CHATBOT_CONTEXT"]) {
  if (config[required] === undefined) throw new Error(`${required} is missing from .env`);
}

const meta = (name) => ({ name, namespace: "agent-platform", labels: { "app.kubernetes.io/part-of": "agent-platform" } });
console.log(
  JSON.stringify({
    apiVersion: "v1",
    kind: "List",
    items: [
      { apiVersion: "v1", kind: "ConfigMap", metadata: meta("agent-platform-env"), data: config },
      { apiVersion: "v1", kind: "Secret", metadata: meta("agent-platform-secrets"), type: "Opaque", stringData: secrets },
    ],
  }),
);
