import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
if (existsSync(".env")) process.loadEnvFile();
const email = process.argv[2]?.toLowerCase();
if (!email) throw Error("Usage: node scripts/admin.js <registered-email>");
const db = new DatabaseSync(process.env.DB_PATH || "data/live.sqlite");
if (
  !db.prepare("UPDATE users SET role='admin' WHERE email=?").run(email).changes
)
  throw Error("No matching account");
console.log("Admin access granted to", email);
db.close();
