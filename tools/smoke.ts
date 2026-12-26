// Boots the real server on a throwaway database and checks what a deploy depends on:
// the page and its assets, the health check, the API, live sync, the guest limit and
// a clean stop. Run after `bun run build`.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "nuzlocke-smoke-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://localhost:${port}`;
const proc = Bun.spawn(["bun", join(import.meta.dir, "../src/server.ts")], {
  env: {
    PATH: process.env.PATH,
    PORT: String(port),
    NUZLOCKE_DB: join(dir, "smoke.db"),
    TRUST_PROXY: "1",
  },
  stdout: "ignore",
  stderr: "inherit",
});

function check(ok: unknown, what: string): asserts ok {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`ok  ${what}`);
}
const create = (ip: string) =>
  fetch(`${base}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ name: "smoke", mode: "soullink" }),
  });

try {
  let up = false;
  for (let i = 0; i < 50 && !up; i++) {
    up = await fetch(`${base}/health`).then((r) => r.ok, () => false);
    if (!up) await Bun.sleep(200);
  }
  check(up, "/health answers");

  const html = await (await fetch(base)).text();
  const assets = [...html.matchAll(/(?:src|href)="(\/(?:app\.js|styles\.css)[^"]*)"/g)].map((m) => m[1]!);
  check(assets.length === 2, "the page references its script and stylesheet");
  for (const path of [...assets, "/fonts/figtree.woff2"]) {
    const res = await fetch(base + path);
    check(res.ok && !res.headers.get("content-type")?.includes("html"), `${path} is served`);
  }

  const res = await create("192.0.2.1");
  check(res.status === 201, "a guest can create a session");
  const { share_id } = (await res.json()) as { share_id: string };
  const headers = { "content-type": "application/json", "x-share-id": share_id };
  const { runs } = (await (await fetch(`${base}/api/sessions/${share_id}`)).json()) as {
    runs: { id: number }[];
  };

  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const synced = new Promise<boolean>((resolve) => {
    ws.onmessage = () => resolve(true);
    setTimeout(() => resolve(false), 5000);
  });
  ws.send(JSON.stringify({ op: "watch", shareId: share_id }));
  await Bun.sleep(300);
  const route = await fetch(`${base}/api/runs/${runs[0]!.id}/routes`, {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Route 1" }),
  });
  check(route.ok, "a route can be added");
  check(await synced, "the change reaches a second client over the WebSocket");

  const { encounters } = (await route.json()) as { encounters: { id: number }[] };
  const setStatus = async (i: number, status: string) => {
    const res = await fetch(`${base}/api/encounters/${encounters[i]!.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ status }),
    });
    return ((await res.json()) as { partner: { status: string } | null }).partner?.status;
  };
  check((await setStatus(0, "boxed")) === "boxed", "boxing one soullink partner boxes the other");
  check((await setStatus(0, "caught")) === "caught", "unboxing one unboxes the other");
  check((await setStatus(1, "fainted")) === "bro_failed", "a fainted partner fails the other");
  check((await setStatus(1, "caught")) === undefined, "alive leaves a partner that isn't boxed alone");

  let last = 201;
  for (let i = 0; i < 31; i++) last = (await create("192.0.2.2")).status;
  check(last === 429, "guest creation is limited per address");
  check((await create("192.0.2.3")).status === 201, "another address is not affected");

  const stopping = Date.now();
  proc.kill("SIGTERM");
  check((await proc.exited) === 0 && Date.now() - stopping < 5000, "stops cleanly on SIGTERM");
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  proc.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
}
process.exit();
