import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Database } from "../db/client.ts";
import { tenants } from "../db/schema.ts";
import type { Auth } from "./server.ts";
import { principals, user } from "./schema.ts";

export class AccessError extends Error {
  readonly status: 401 | 403;
  constructor(status: 401 | 403, message: string) {
    super(message);
    this.status = status;
  }
}

export type Principal =
  | { userId: string; role: "tenant"; tenantId: string }
  | { userId: string; role: "platform-admin"; tenantId: null };

export async function resolvePrincipal(db: Database, auth: Auth, headers: Headers) {
  const verified = await auth.api.getSession({ headers });
  if (!verified?.user.emailVerified) throw new AccessError(401, "Verified sign-in required");
  const identity = verified.user;
  return db.transaction(async (tx): Promise<Principal> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${identity.id}, 0))`);
    const [existing] = await tx.select().from(principals).where(eq(principals.userId, identity.id));
    if (existing) {
      if (!existing.active) throw new AccessError(403, "Account disabled");
      if (existing.role === "platform-admin" && existing.tenantId === null) {
        return { userId: identity.id, role: "platform-admin", tenantId: null };
      }
      if (existing.role === "tenant" && existing.tenantId) {
        return { userId: identity.id, role: "tenant", tenantId: existing.tenantId };
      }
      throw new AccessError(403, "Invalid principal scope");
    }
    const tenantId = randomUUID();
    await tx.insert(tenants).values({ id: tenantId, name: identity.name });
    await tx.insert(principals).values({ userId: identity.id, role: "tenant", tenantId });
    return { userId: identity.id, role: "tenant", tenantId };
  });
}

export function requireTenant(principal: Principal) {
  if (principal.role !== "tenant") throw new AccessError(403, "Tenant access required");
  return principal.tenantId;
}

export function requirePlatformAdmin(principal: Principal) {
  if (principal.role !== "platform-admin") throw new AccessError(403, "Platform admin required");
}

export async function provisionPlatformAdmin(db: Database, userId: string) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
    const [identity] = await tx.select().from(user).where(eq(user.id, userId));
    if (!identity?.emailVerified) throw new Error("A verified account is required");
    const [existing] = await tx.select().from(principals).where(eq(principals.userId, userId));
    if (existing) throw new Error("Existing principal must be managed explicitly");
    await tx.insert(principals).values({ userId, role: "platform-admin" });
  });
}
