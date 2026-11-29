import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client.ts";
import { bots, memberships, platformAdmins, tenants } from "../db/schema.ts";

// Server-side only. The authentication boundary must obtain this principal
// from a verified session, never from a request body or model output.
export type VerifiedPrincipal = Readonly<{ id: string }>;

export class AccessDenied extends Error {
  constructor() {
    super("Access denied");
    this.name = "AccessDenied";
  }
}

const id = z.string().uuid();
const name = z.string().trim().min(1).max(200);
const principalId = z.string().min(1).max(512);
const grantInput = z
  .object({
    attachmentGranted: z.boolean(),
    voiceGranted: z.boolean(),
    internetGranted: z.boolean(),
    scheduleOverrideGranted: z.boolean(),
  })
  .strict();
const botInput = z
  .object({
    name,
    systemInstructions: z.string().max(100000).nullable().optional(),
    requireGroupMention: z.boolean().optional(),
    attachmentsEnabled: z.boolean().optional(),
    voiceEnabled: z.boolean().optional(),
    internetEnabled: z.boolean().optional(),
  })
  .strict();
const overrideInput = z
  .object({
    maxActiveSchedules: z.number().int().positive().max(2147483647).nullable(),
    minScheduleIntervalSeconds: z.number().int().nonnegative().max(2147483647).nullable(),
  })
  .strict();

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function requirePlatformAdmin(tx: Tx, principal: VerifiedPrincipal) {
  const [admin] = await tx
    .select({ principalId: platformAdmins.principalId })
    .from(platformAdmins)
    .where(eq(platformAdmins.principalId, principalId.parse(principal.id)))
    .for("share");
  if (!admin) throw new AccessDenied();
}

async function requireTenantAdmin(
  tx: Tx,
  principal: VerifiedPrincipal,
  tenantId: string,
  lock: "share" | "update" = "share",
) {
  const [membership] = await tx
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.principalId, principalId.parse(principal.id)),
        eq(memberships.tenantId, id.parse(tenantId)),
      ),
    )
    .for("share");
  if (!membership || membership.role === "member") throw new AccessDenied();
  const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).for(lock);
  if (!tenant) throw new AccessDenied();
  return tenant;
}

function checkCapabilities(
  tenant: typeof tenants.$inferSelect,
  settings: {
    attachmentsEnabled?: boolean;
    voiceEnabled?: boolean;
    internetEnabled?: boolean;
  },
) {
  if (
    (settings.attachmentsEnabled && !tenant.attachmentGranted) ||
    (settings.voiceEnabled && !tenant.voiceGranted) ||
    (settings.internetEnabled && !tenant.internetGranted)
  ) {
    throw new AccessDenied();
  }
}

export function platformStore(db: Database) {
  return {
    async registerTenant(principal: VerifiedPrincipal, tenantName: string) {
      const actor = principalId.parse(principal.id);
      return db.transaction(async (tx) => {
        const [tenant] = await tx
          .insert(tenants)
          .values({ name: name.parse(tenantName) })
          .returning();
        await tx
          .insert(memberships)
          .values({ tenantId: tenant.id, principalId: actor, role: "owner" });
        return tenant;
      });
    },

    async listManagedTenants(principal: VerifiedPrincipal) {
      return db
        .select({ tenant: tenants, role: memberships.role })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .where(eq(memberships.principalId, principalId.parse(principal.id)));
    },

    async setTenantGrants(principal: VerifiedPrincipal, tenantId: string, input: unknown) {
      const grants = grantInput.parse(input);
      return db.transaction(async (tx) => {
        await requirePlatformAdmin(tx, principal);
        const [tenant] = await tx
          .update(tenants)
          .set(grants)
          .where(eq(tenants.id, id.parse(tenantId)))
          .returning();
        if (!tenant) throw new AccessDenied();
        return tenant;
      });
    },

    async setScheduleOverride(principal: VerifiedPrincipal, tenantId: string, input: unknown) {
      const values = overrideInput.parse(input);
      return db.transaction(async (tx) => {
        const tenant = await requireTenantAdmin(tx, principal, tenantId, "update");
        if (!tenant.scheduleOverrideGranted) throw new AccessDenied();
        const [updated] = await tx
          .update(tenants)
          .set(values)
          .where(eq(tenants.id, tenantId))
          .returning();
        return updated;
      });
    },

    async createBot(principal: VerifiedPrincipal, tenantId: string, input: unknown) {
      const values = botInput.parse(input);
      return db.transaction(async (tx) => {
        const tenant = await requireTenantAdmin(tx, principal, tenantId);
        checkCapabilities(tenant, values);
        const [bot] = await tx
          .insert(bots)
          .values({ ...values, tenantId })
          .returning();
        return bot;
      });
    },

    async updateBot(principal: VerifiedPrincipal, tenantId: string, botId: string, input: unknown) {
      const values = botInput.partial().parse(input);
      if (!Object.keys(values).length) throw new Error("No settings supplied");
      return db.transaction(async (tx) => {
        const tenant = await requireTenantAdmin(tx, principal, tenantId);
        checkCapabilities(tenant, values);
        const [bot] = await tx
          .update(bots)
          .set(values)
          .where(and(eq(bots.tenantId, tenantId), eq(bots.id, id.parse(botId))))
          .returning();
        if (!bot) throw new AccessDenied();
        return bot;
      });
    },

    async listBots(principal: VerifiedPrincipal, tenantId: string) {
      return db.transaction(async (tx) => {
        await requireTenantAdmin(tx, principal, tenantId);
        return tx.select().from(bots).where(eq(bots.tenantId, tenantId)).orderBy(bots.createdAt);
      });
    },

    async getBotCapabilities(principal: VerifiedPrincipal, tenantId: string, botId: string) {
      return db.transaction(async (tx) => {
        const tenant = await requireTenantAdmin(tx, principal, tenantId);
        const [bot] = await tx
          .select()
          .from(bots)
          .where(and(eq(bots.tenantId, tenantId), eq(bots.id, id.parse(botId))));
        if (!bot) throw new AccessDenied();
        return {
          attachments: tenant.attachmentGranted && bot.attachmentsEnabled,
          voice: tenant.voiceGranted && bot.voiceEnabled,
          internet: tenant.internetGranted && bot.internetEnabled,
          requireGroupMention: bot.requireGroupMention,
          maxActiveSchedules: tenant.scheduleOverrideGranted ? tenant.maxActiveSchedules : null,
          minScheduleIntervalSeconds: tenant.scheduleOverrideGranted
            ? tenant.minScheduleIntervalSeconds
            : null,
        };
      });
    },
  };
}
