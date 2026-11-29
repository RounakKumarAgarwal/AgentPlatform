import { openDatabase } from "../db/client.ts";
import { provisionPlatformAdmin } from "./principal.ts";

const url = process.env.DATABASE_URL;
const userId = process.argv[2];
if (!url || !userId || process.argv.length !== 3) {
  throw new Error("Usage: node src/auth/bootstrap-admin.ts VERIFIED_USER_ID");
}
const connection = openDatabase(url);
try {
  await provisionPlatformAdmin(connection.db, userId);
  console.log("Platform administrator provisioned");
} finally {
  await connection.close();
}
