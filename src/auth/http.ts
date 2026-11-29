import { AccessError, resolvePrincipal } from "./principal.ts";
import { serverServices } from "./server.ts";

export async function authenticate(request: Request) {
  const { db, auth } = serverServices();
  const principal = await resolvePrincipal(db, auth, request.headers);
  return { db, principal };
}

export function requireSameOrigin(request: Request) {
  const base = process.env.BETTER_AUTH_URL;
  if (!base || request.headers.get("origin") !== new URL(base).origin) {
    throw new AccessError(403, "Request origin is not authorized");
  }
}

export function apiError(error: unknown) {
  if (error instanceof AccessError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  return Response.json({ error: "Service unavailable" }, { status: 503 });
}
