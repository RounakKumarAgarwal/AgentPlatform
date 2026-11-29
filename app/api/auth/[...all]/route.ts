import { serverServices } from "../../../../src/auth/server.ts";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  try {
    return await serverServices().auth.handler(request);
  } catch {
    return Response.json({ error: "Authentication service unavailable" }, { status: 503 });
  }
}

export const GET = handle;
export const POST = handle;
