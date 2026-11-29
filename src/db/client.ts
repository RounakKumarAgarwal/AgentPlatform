import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.ts";

export function openDatabase(url: string) {
  if (!url) throw new Error("DATABASE_URL is required");
  const client = postgres(url, { max: 5, connect_timeout: 5, idle_timeout: 20 });
  return { db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}

export type Database = ReturnType<typeof openDatabase>["db"];
