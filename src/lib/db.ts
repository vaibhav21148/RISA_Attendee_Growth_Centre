import postgres from "postgres";

// One shared client per server instance. `prepare: false` keeps it compatible
// with Supabase's transaction pooler (port 6543).
const globalForDb = globalThis as unknown as { sql?: postgres.Sql };

export const sql =
  globalForDb.sql ??
  postgres(process.env.DATABASE_URL ?? "", {
    prepare: false,
    max: 5,
    idle_timeout: 20,
    connect_timeout: 10,
    fetch_types: false, // skip the pg_type lookup on every new connection (no array columns used)
    types: {
      // return numeric as JS number (all our numerics are small)
      numeric: {
        to: 1700,
        from: [1700],
        serialize: (x: number) => String(x),
        parse: (x: string) => Number(x),
      },
    },
  });

if (process.env.NODE_ENV !== "production") globalForDb.sql = sql;

/** Bump the data version so every cached metric snapshot is rebuilt. */
export async function bumpDataVersion(tx: postgres.Sql | postgres.TransactionSql = sql) {
  await tx`
    insert into meta (key, value) values ('data_version', '1')
    on conflict (key) do update set value = (meta.value::bigint + 1)::text`;
}

export async function logChange(
  tx: postgres.Sql | postgres.TransactionSql,
  actor: "user" | "copilot" | "import",
  entity: string,
  entityId: string | null,
  action: string,
  detail: Record<string, unknown>,
) {
  await tx`
    insert into change_log (actor, entity, entity_id, action, detail)
    values (${actor}, ${entity}, ${entityId}, ${action}, ${tx.json(detail as postgres.JSONValue)})`;
}
