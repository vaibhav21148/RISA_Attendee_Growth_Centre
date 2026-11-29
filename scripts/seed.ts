/** npm run seed — create schema and load the original RISA dataset (also resets everything). */
import postgres from "postgres";
import { seedDatabase } from "../src/lib/seedCore";

const sql = postgres(process.env.DATABASE_URL ?? "", { prepare: false, max: 1, onnotice: () => {} });

seedDatabase(sql, process.cwd(), console.log)
  .then(() => sql.end())
  .catch(async (e) => {
    console.error(e);
    await sql.end();
    process.exit(1);
  });
