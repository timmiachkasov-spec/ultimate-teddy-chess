import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

const database = globalThis as unknown as { ultimateTeddyPool?: Pool };

/** One connection pool per server process, including development hot reloads. */
export function getPool(): Pool {
  if (database.ultimateTeddyPool) return database.ultimateTeddyPool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for account and game storage.");
  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
  });
  pool.on("error", () => console.error("An idle PostgreSQL connection was interrupted."));
  database.ultimateTeddyPool = pool;
  return pool;
}

export function getDb() {
  return drizzle(getPool(), { schema });
}

/** The same checked-out connection owns BEGIN, every query, and COMMIT. */
export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>, pool = getPool()): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout = '5s'");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
