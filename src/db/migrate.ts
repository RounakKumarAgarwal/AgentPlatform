import { openDatabase } from "./client.ts";
import { migrate } from "./migrations.ts";

const { db, close } = openDatabase(process.env.DATABASE_URL ?? "");
try {
  await migrate(db);
  console.log("Platform database migrations applied");
} finally {
  await close();
}
