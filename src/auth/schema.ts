import { boolean, check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { tenants } from "../db/schema.ts";

const created = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updated = () => timestamp("updated_at", { withTimezone: true }).defaultNow().notNull();
const date = (name: string) => timestamp(name, { withTimezone: true });

export const user = pgTable("ap_auth_user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: created(),
  updatedAt: updated(),
});

export const session = pgTable(
  "ap_auth_session",
  {
    id: text("id").primaryKey(),
    expiresAt: date("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: created(),
    updatedAt: updated(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [index("ap_auth_session_user").on(t.userId)],
);

export const account = pgTable(
  "ap_auth_account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: date("access_token_expires_at"),
    refreshTokenExpiresAt: date("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("ap_auth_account_user").on(t.userId)],
);

export const verification = pgTable(
  "ap_auth_verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: date("expires_at").notNull(),
    createdAt: created(),
    updatedAt: updated(),
  },
  (t) => [index("ap_auth_verification_identifier").on(t.identifier)],
);

export const principals = pgTable(
  "ap_principals",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id),
    role: text("role", { enum: ["tenant", "platform-admin"] }).notNull(),
    tenantId: uuid("tenant_id").references(() => tenants.id),
    active: boolean("active").notNull().default(true),
  },
  (t) => [
    check(
      "ap_principal_role_scope",
      sql`(${t.role} = 'tenant' and ${t.tenantId} is not null) or
        (${t.role} = 'platform-admin' and ${t.tenantId} is null)`,
    ),
  ],
);

export const authSchema = { user, session, account, verification };
