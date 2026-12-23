// Writes a consistent copy of the live SQLite database to <db dir>/backups and keeps
// the newest 14. Safe while the server runs (VACUUM INTO reads one snapshot).
import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const KEEP = 14;
const file = process.env.NUZLOCKE_DB ?? "data/nuzlocke.db";
const dir = join(dirname(file), "backups");
mkdirSync(dir, { recursive: true });

const target = join(dir, `nuzlocke-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
const db = new Database(file, { readwrite: true, create: false });
db.run("PRAGMA busy_timeout = 5000");
db.run("VACUUM INTO ?", [target]);
db.close();

const copies = readdirSync(dir).filter((f) => /^nuzlocke-.*\.db$/.test(f)).sort();
for (const old of copies.slice(0, -KEEP)) rmSync(join(dir, old));
console.log(target);
