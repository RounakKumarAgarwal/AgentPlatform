import { apiError, authenticate } from "../../../../src/auth/http.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { principal } = await authenticate(request);
    return Response.json(principal, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
