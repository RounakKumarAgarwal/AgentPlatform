import { asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { apiError, authenticate, requireSameOrigin } from "../../../../src/auth/http.ts";
import { requireTenant } from "../../../../src/auth/principal.ts";
import { bots } from "../../../../src/db/schema.ts";

export const dynamic = "force-dynamic";

const input = z
  .object({
    name: z.string().trim().min(1).max(200),
    systemPrompt: z.string().max(50000).optional(),
  })
  .strict();

export async function GET(request: Request) {
  try {
    const { db, principal } = await authenticate(request);
    const tenantId = requireTenant(principal);
    const rows = await db
      .select()
      .from(bots)
      .where(eq(bots.tenantId, tenantId))
      .orderBy(asc(bots.createdAt), asc(bots.id));
    return Response.json(rows, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { db, principal } = await authenticate(request);
    const tenantId = requireTenant(principal);
    const parsed = input.safeParse(await request.json());
    if (!parsed.success) return Response.json({ error: "Invalid bot settings" }, { status: 400 });
    const [bot] = await db
      .insert(bots)
      .values({ tenantId, id: randomUUID(), ...parsed.data })
      .returning();
    return Response.json(bot, { status: 201 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    return apiError(error);
  }
}
