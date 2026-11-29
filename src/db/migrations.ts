import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "./client.ts";

// Append-only migrations execute under a transaction-scoped advisory lock.
const migrations = [
  {
    version: 1,
    statements: [
      "CREATE TYPE tenant_role AS ENUM ('owner', 'admin', 'member')",
      `CREATE TABLE tenants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL CONSTRAINT tenant_name_nonempty CHECK (length(trim(name)) BETWEEN 1 AND 200),
        attachment_granted boolean NOT NULL DEFAULT false,
        voice_granted boolean NOT NULL DEFAULT false,
        internet_granted boolean NOT NULL DEFAULT false,
        schedule_override_granted boolean NOT NULL DEFAULT false,
        max_active_schedules integer CONSTRAINT tenant_max_schedules_positive CHECK (max_active_schedules > 0),
        min_schedule_interval_seconds integer CONSTRAINT tenant_min_interval_nonnegative CHECK (min_schedule_interval_seconds >= 0),
        created_at timestamptz NOT NULL DEFAULT now()
      )`,
      "CREATE TABLE platform_admins (principal_id text PRIMARY KEY)",
      `CREATE TABLE tenant_memberships (
        tenant_id uuid NOT NULL REFERENCES tenants(id),
        principal_id text NOT NULL,
        role tenant_role NOT NULL,
        PRIMARY KEY (tenant_id, principal_id)
      )`,
      `CREATE TABLE logical_bots (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id uuid NOT NULL REFERENCES tenants(id),
        name text NOT NULL CONSTRAINT bot_name_nonempty CHECK (length(trim(name)) BETWEEN 1 AND 200),
        system_instructions text,
        require_group_mention boolean NOT NULL DEFAULT true,
        attachments_enabled boolean NOT NULL DEFAULT false,
        voice_enabled boolean NOT NULL DEFAULT false,
        internet_enabled boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT logical_bots_tenant_id_id UNIQUE (tenant_id, id)
      )`,
      "CREATE INDEX tenant_memberships_principal_idx ON tenant_memberships (principal_id, tenant_id)",
    ],
  },
] as const;

export async function migrate(db: Database) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(725035830, 1)`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS platform_schema_migrations (
      version integer PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = await tx.execute<{ version: number; checksum: string }>(
      sql`SELECT version, checksum FROM platform_schema_migrations ORDER BY version`,
    );
    for (const [index, row] of applied.entries()) {
      if (row.version !== migrations[index]?.version)
        throw new Error("Unsupported migration history");
    }
    for (const migration of migrations) {
      const checksum = createHash("sha256")
        .update(JSON.stringify(migration.statements))
        .digest("hex");
      const previous = applied.find((row) => row.version === migration.version);
      if (previous) {
        if (previous.checksum !== checksum) throw new Error("Applied migration checksum mismatch");
        continue;
      }
      for (const statement of migration.statements) await tx.execute(sql.raw(statement));
      await tx.execute(
        sql`INSERT INTO platform_schema_migrations (version, checksum) VALUES (${migration.version}, ${checksum})`,
      );
    }
  });
}
