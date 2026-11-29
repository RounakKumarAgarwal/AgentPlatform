import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const tenantRole = pgEnum("tenant_role", ["owner", "admin", "member"]);

export const tenants = pgTable(
  "tenants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    attachmentGranted: boolean("attachment_granted").notNull().default(false),
    voiceGranted: boolean("voice_granted").notNull().default(false),
    internetGranted: boolean("internet_granted").notNull().default(false),
    scheduleOverrideGranted: boolean("schedule_override_granted").notNull().default(false),
    maxActiveSchedules: integer("max_active_schedules"),
    minScheduleIntervalSeconds: integer("min_schedule_interval_seconds"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("tenant_name_nonempty", sql`length(trim(${t.name})) between 1 and 200`),
    check("tenant_max_schedules_positive", sql`${t.maxActiveSchedules} > 0`),
    check("tenant_min_interval_nonnegative", sql`${t.minScheduleIntervalSeconds} >= 0`),
  ],
);

export const platformAdmins = pgTable("platform_admins", {
  principalId: text("principal_id").primaryKey(),
});

export const memberships = pgTable(
  "tenant_memberships",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    principalId: text("principal_id").notNull(),
    role: tenantRole("role").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.principalId] }),
    index("tenant_memberships_principal_idx").on(t.principalId, t.tenantId),
  ],
);

export const bots = pgTable(
  "logical_bots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    name: text("name").notNull(),
    systemInstructions: text("system_instructions"),
    requireGroupMention: boolean("require_group_mention").notNull().default(true),
    attachmentsEnabled: boolean("attachments_enabled").notNull().default(false),
    voiceEnabled: boolean("voice_enabled").notNull().default(false),
    internetEnabled: boolean("internet_enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("logical_bots_tenant_id_id").on(t.tenantId, t.id),
    check("bot_name_nonempty", sql`length(trim(${t.name})) between 1 and 200`),
  ],
);
