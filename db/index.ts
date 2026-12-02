import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "@/db/schema";

export const connectionString =
  process.env.DATABASE_URL ?? "postgres://vault:vault@localhost:5432/vault";

// How many connections the app's main pool may open (`DATABASE_POOL_MAX`,
// default 4, at most 20). It used to be one, which made every query of a
// request wait for the one before it: a document page's dozen "parallel" reads
// ran in series (docs/25 slice 7). Budget it with the collab server (5) and the
// document write-lock pool (4) against Postgres' `max_connections` (100).
// Only transaction-scoped advisory locks are used, so nothing depends on
// sharing one connection; `DATABASE_POOL_MAX=1` restores the old behavior.
const poolMax = Number.parseInt(process.env.DATABASE_POOL_MAX ?? "", 10);

export const client = postgres(connectionString, {
  max: Number.isFinite(poolMax) && poolMax > 0 ? Math.min(poolMax, 20) : 4,
  prepare: false,
});

export const db = drizzle(client, { schema });
