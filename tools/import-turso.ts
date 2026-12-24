// One-time move from Turso to the local SQLite file.
//
//   TURSO_DATABASE_URL=libsql://… TURSO_AUTH_TOKEN=… bun tools/import-turso.ts
//
// Turso is only read, inside one read transaction. The copy is built next to the
// target (NUZLOCKE_DB), compared row by row, and only then moved into place, so a
// failed run changes nothing. A target that already holds data is refused unless
// --replace is given, and is then kept as <file>.before-import-<time>.
// Stop the server first: it must not have the old file open.
import { Database } from "bun:sqlite";
import { createClient, type InValue } from "@libsql/client";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname } from "node:path";

const PAGE = 1000;
const target = process.env.NUZLOCKE_DB ?? "data/nuzlocke.db";
const url = process.env.TURSO_DATABASE_URL;
const replace = process.argv.includes("--replace");
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const dropFiles = (file: string) => {
  for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(file + suffix, { force: true });
};

async function main() {
  if (!url) throw new Error("TURSO_DATABASE_URL is not set");

  let targetRows = 0;
  if (existsSync(target)) {
    const old = new Database(target);
    // Folds a leftover write-ahead log into the file, so moving the file moves everything.
    old.run("PRAGMA wal_checkpoint(TRUNCATE)");
    const tables = old.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    for (const table of ["users", "sessions"])
      if (tables.some((t) => t.name === table))
        targetRows += (old.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    old.close();
    if (targetRows && !replace)
      throw new Error(`${target} already holds users or sessions. Use --replace to replace it (a copy is kept).`);
  }

  mkdirSync(dirname(target), { recursive: true });
  const temp = `${target}.importing`;
  dropFiles(temp);
  const remote = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  const source = await remote.transaction("read");
  const local = new Database(temp, { create: true, readwrite: true });
  try {
    local.run("PRAGMA foreign_keys = OFF");
    const schema = await source.execute(
      `SELECT type, name, sql FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE 'libsql\\_%' ESCAPE '\\'
       ORDER BY type = 'table' DESC, rowid`,
    );
    const tables = schema.rows.filter((r) => r.type === "table").map((r) => String(r.name));
    if (!tables.includes("sessions")) throw new Error("the Turso database has no sessions table: wrong URL?");
    for (const row of schema.rows) local.run(String(row.sql));

    for (const table of tables) {
      let last: InValue = -1;
      let count = 0;
      for (;;) {
        const page = await source.execute({
          sql: `SELECT rowid AS _rowid, * FROM ${quote(table)} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`,
          args: [last],
        });
        if (!page.rows.length) break;
        const columns = page.columns.slice(1);
        const list = columns.map(quote).join(", ");
        const rows = page.rows.map((r) => columns.map((_, i) => r[i + 1] as string | number | null));
        const insert = local.prepare(
          `INSERT INTO ${quote(table)} (${list}) VALUES (${columns.map(() => "?").join(", ")})`,
        );
        local.transaction(() => rows.forEach((r) => insert.run(...r)))();

        const copied = local
          .query(`SELECT ${list} FROM ${quote(table)} WHERE rowid > ? ORDER BY rowid LIMIT ${PAGE}`)
          .values(Number(last));
        if (JSON.stringify(copied) !== JSON.stringify(rows)) throw new Error(`${table}: the copy differs from Turso`);
        count += rows.length;
        last = page.rows[page.rows.length - 1]![0] as InValue;
      }
      const total = Number((await source.execute(`SELECT count(*) FROM ${quote(table)}`)).rows[0]![0]);
      if (total !== count) throw new Error(`${table}: copied ${count} of ${total} rows`);
      console.log(`${table}: ${count} rows`);
    }

    // Keep the id counters, so the ids of deleted rows are not handed out again.
    const counters = await source.execute("SELECT name, seq FROM sqlite_sequence");
    local.run("DELETE FROM sqlite_sequence");
    for (const row of counters.rows)
      if (tables.includes(String(row.name)))
        local.run("INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", [String(row.name), Number(row.seq)]);

    const integrity = local.query("PRAGMA integrity_check").values()[0]?.[0];
    if (integrity !== "ok") throw new Error(`integrity check: ${integrity}`);
    const orphans = local.query("PRAGMA foreign_key_check").values().length;
    if (orphans) console.warn(`note: ${orphans} rows point at a deleted parent; Turso has them too, copied as they are`);
    local.close();
  } catch (err) {
    local.close();
    dropFiles(temp);
    throw err;
  } finally {
    source.close();
    remote.close();
  }

  if (targetRows) {
    const kept = `${target}.before-import-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    renameSync(target, kept);
    console.log(`the previous database is kept as ${kept}`);
  }
  dropFiles(target);
  renameSync(temp, target);
  console.log(`done: ${target}`);
}

main().catch((err) => {
  console.error(`Import failed, nothing changed: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});
