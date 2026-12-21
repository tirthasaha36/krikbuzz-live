import pg from "pg";
import { cloud } from "../cloud.js";
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || process.env.POSTGRES_URL,
  max: 4,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
});
pool.on("error", (err) => console.error(err.message));
export default cloud(pool);
