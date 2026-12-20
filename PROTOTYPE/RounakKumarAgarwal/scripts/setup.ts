// `npm run setup`: applies the database migrations. Nothing else: a new platform has no tenants,
// bots, messaging accounts or credentials. Tenants register and connect their own in the dashboard.
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, getPool } from "../agent/lib/db/client.js";

await migrate(db(), { migrationsFolder: "./drizzle" });
console.log("Database migrations applied");
await getPool().end();
