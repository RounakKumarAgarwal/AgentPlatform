import { sql } from "drizzle-orm";
import { pathToFileURL } from "node:url";
import { openDatabase, type Database } from "./client.ts";

const migration = `
CREATE TABLE ap_tenants (
  id uuid PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ap_bots (
  tenant_id uuid NOT NULL REFERENCES ap_tenants(id), id uuid NOT NULL, name text NOT NULL,
  system_prompt text, require_mention boolean NOT NULL DEFAULT true,
  attachments boolean NOT NULL DEFAULT false, voice_input boolean NOT NULL DEFAULT false,
  internet boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE ap_connections (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, id uuid NOT NULL,
  adapter text NOT NULL, external_identity text NOT NULL, active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, id), FOREIGN KEY (tenant_id, bot_id) REFERENCES ap_bots
);
CREATE TABLE ap_destinations (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, id uuid NOT NULL, connection_id uuid NOT NULL,
  external_key text NOT NULL, provider boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, id),
  FOREIGN KEY (tenant_id, bot_id, connection_id) REFERENCES ap_connections,
  UNIQUE (tenant_id, bot_id, connection_id, external_key)
);
CREATE TABLE ap_conversations (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, id uuid NOT NULL, destination_id uuid NOT NULL,
  external_thread text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, id),
  FOREIGN KEY (tenant_id, bot_id, destination_id) REFERENCES ap_destinations,
  UNIQUE (tenant_id, bot_id, destination_id, external_thread)
);
CREATE TABLE ap_messages (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, conversation_id uuid NOT NULL, id uuid NOT NULL,
  source_event text NOT NULL, direction text NOT NULL, body text NOT NULL, sender_id text,
  event_time timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, conversation_id, id),
  FOREIGN KEY (tenant_id, bot_id, conversation_id) REFERENCES ap_conversations,
  UNIQUE (tenant_id, bot_id, conversation_id, source_event),
  CONSTRAINT ap_message_direction CHECK (direction IN ('incoming', 'agent', 'application'))
);
CREATE INDEX ap_message_search ON ap_messages USING gin(to_tsvector('simple', body));
CREATE INDEX ap_message_history ON ap_messages (tenant_id, bot_id, conversation_id, event_time, id);
CREATE TABLE ap_knowledge (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, id uuid NOT NULL,
  conversation_id uuid NOT NULL, source_message_id uuid NOT NULL,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, id),
  FOREIGN KEY (tenant_id, bot_id, conversation_id, source_message_id) REFERENCES ap_messages
);
`;

const vaultMigration = `
CREATE TABLE ap_bot_secrets (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, name text NOT NULL,
  ciphertext text NOT NULL, access_scope text NOT NULL, origin text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, name),
  FOREIGN KEY (tenant_id, bot_id) REFERENCES ap_bots,
  CHECK (access_scope IN ('all', 'provider'))
);
CREATE TABLE ap_secret_destinations (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, name text NOT NULL, destination_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, bot_id, name, destination_id),
  FOREIGN KEY (tenant_id, bot_id, name) REFERENCES ap_bot_secrets ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, bot_id, destination_id) REFERENCES ap_destinations
);
`;

const tasksMigration = `
CREATE TABLE ap_tasks (
  tenant_id uuid NOT NULL, bot_id uuid NOT NULL, id uuid NOT NULL,
  conversation_id uuid, idempotency_key text NOT NULL, handler text NOT NULL,
  payload jsonb NOT NULL, status text NOT NULL DEFAULT 'queued',
  attempts integer NOT NULL DEFAULT 0, max_attempts integer NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(), lease_id uuid, lease_until timestamptz,
  checkpoint jsonb, result jsonb, failure text, cancel_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, bot_id, id), UNIQUE (tenant_id, bot_id, idempotency_key),
  FOREIGN KEY (tenant_id, bot_id) REFERENCES ap_bots,
  FOREIGN KEY (tenant_id, bot_id, conversation_id) REFERENCES ap_conversations,
  CHECK (status IN ('queued', 'retrying', 'running', 'waiting-for-external-event',
    'waiting-for-human', 'succeeded', 'failed', 'cancelled', 'expired')),
  CHECK (attempts >= 0 AND max_attempts >= 1 AND attempts <= max_attempts),
  CHECK ((status = 'running' AND lease_id IS NOT NULL AND lease_until IS NOT NULL)
    OR (status <> 'running' AND lease_id IS NULL AND lease_until IS NULL))
);
CREATE INDEX ap_task_due ON ap_tasks (tenant_id, bot_id, available_at, id)
  WHERE status IN ('queued', 'retrying');
`;

const migrations = [migration, vaultMigration, tasksMigration];

export async function migrate(db: Database) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(721034625)`);
    await tx.execute(sql`
      CREATE TABLE IF NOT EXISTS ap_schema_migrations (
        version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const versions = await tx.execute<{ version: number }>(
      sql`SELECT version FROM ap_schema_migrations ORDER BY version`,
    );
    if (
      versions.length > migrations.length ||
      versions.some((row, index) => row.version !== index + 1)
    ) {
      throw new Error("Unsupported application database migration version");
    }
    for (let index = versions.length; index < migrations.length; index++) {
      for (const statement of migrations[index]
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean)) {
        await tx.execute(sql.raw(statement));
      }
      await tx.execute(sql`INSERT INTO ap_schema_migrations (version) VALUES (${index + 1})`);
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required");
  const connection = openDatabase(url);
  try {
    await migrate(connection.db);
    console.log("Application migrations applied");
  } finally {
    await connection.close();
  }
}
