# Deployment

The tracker runs on the **same VPS as toon-household**, as its own Docker Compose stack in
`/opt/nuzlocke-tracker`. It has no proxy of its own: toon-household's Caddy owns ports 80/443,
terminates TLS for `NUZLOCKE_HOSTNAME` and proxies to the `nuzlocke` container over
toon-household's Docker network. No port is published by this stack.

```
browser ──https/wss──▶ toon-household caddy :443 ──▶ nuzlocke:3001 (network toon-household_toon)
                          └─▶ app:3001 (toon-household)
```

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | every push to `main`, every PR | typecheck, build, smoke test; PRs also build the image |
| `release.yml` | push to `main`, tag `v*`, manual | the same checks, then an amd64 + arm64 image to `ghcr.io/toonvish/nutzelock-tracker`, then **deploy** if `DEPLOY_ENABLED` is `true` |
| `deploy.yml` | called by release, or manual | SSH with a forced-command key: `deploy sha256:<digest>` |

**The live server** (`nuzlocke.toon-recipe.de`, set up 2026-12-24) was installed without root, so two paths
differ from the ones below: the stack is in `/home/toon/nuzlocke-tracker` instead of `/opt/nuzlocke-tracker`,
and the deploy command is `/home/toon/bin/nuzlocke-deploy`. By hand it needs
`NUZLOCKE_APP_DIR=$HOME/nuzlocke-tracker` in front; the forced command in `authorized_keys` sets it already.
A cron job of the user `toon` runs the backup at 04:20 and copies it to `~/backups/nuzlocke`.

A deploy that does not become healthy is not adopted: `.env` keeps naming the last healthy image.

## One-time setup

All commands on the VPS unless noted. toon-household must already be running there. The examples
use `nuzlocke.toon-recipe.de`.

### 1. DNS

Point an `A` record for the hostname at the VPS and wait until `dig +short <hostname>` shows its
address. Do this before step 2: Caddy asks for a certificate at once, and failed attempts count
against Let's Encrypt's rate limit.

### 2. toon-household's Caddy

```bash
toon-household-deploy sync-config
cd /opt/toon-household
echo 'NUZLOCKE_HOSTNAME=nuzlocke.toon-recipe.de' >> .env
docker compose up -d caddy
```

Until the tracker runs, the hostname answers 502. toon-household is unaffected.

### 3. Discord login

At <https://discord.com/developers/applications>, under **OAuth2**, add the redirect URL
`https://<hostname>/auth/discord/callback` and note the client ID and secret.

### 4. The stack directory

```bash
sudo mkdir -p /opt/nuzlocke-tracker && sudo chown "$USER" /opt/nuzlocke-tracker
cd /opt/nuzlocke-tracker
BASE=https://raw.githubusercontent.com/Toonvish/nutzelock-tracker/main
curl -fsSL "$BASE/docker-compose.yml" -o docker-compose.yml
curl -fsSL "$BASE/docker/env.example" -o .env
chmod 600 .env
sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" .env
nano .env        # DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET
docker compose config -q && echo valid
```

### 5. First start

The first push to `main` publishes the image. A new GHCR package can be private: GitHub → Packages →
`nutzelock-tracker` → Package settings → Change visibility → **Public** (or run
`docker login ghcr.io` once on the VPS).

```bash
docker compose pull
```

**Moving from Render/Turso?** Bring the data over now, before the first start. The tracker keeps its
data in a local SQLite file in the volume; Turso is not needed afterwards.

1. Suspend the Render service, so nobody edits a run that has already been copied.
2. Get the values from Turso: `turso db show <name> --url` and `turso db tokens create <name>`
   (or copy both from the Render service's environment).
3. Copy the data. Turso is only read, and every row is compared before the new file is used:

   ```bash
   export TURSO_DATABASE_URL='libsql://…'
   read -rs TURSO_AUTH_TOKEN && export TURSO_AUTH_TOKEN      # paste the token, Enter
   docker compose run --rm -e TURSO_DATABASE_URL -e TURSO_AUTH_TOKEN nuzlocke bun tools/import-turso.ts
   unset TURSO_AUTH_TOKEN TURSO_DATABASE_URL
   ```

   Do not put these two into `.env`. If the tracker has already been started and used, run
   `docker compose stop` first and add `--replace`; the previous file is kept next to the new one.

Then start it:

```bash
docker compose up -d
docker compose ps        # STATUS becomes "healthy"
```

Share links keep their path (`/s/<id>`), only the hostname changes. Everybody logs in with Discord once
more and finds their runs again. Delete the Turso database and the Render service once all runs are
confirmed on the new address.

### 6. Automatic deploys

1. Install the deploy command:

   ```bash
   sudo curl -fsSL https://raw.githubusercontent.com/Toonvish/nutzelock-tracker/main/docker/nuzlocke-deploy.sh \
     -o /usr/local/bin/nuzlocke-deploy
   sudo chmod 755 /usr/local/bin/nuzlocke-deploy
   nuzlocke-deploy status
   ```

2. Create a key for this repository only (on your machine, not the VPS):

   ```bash
   ssh-keygen -t ed25519 -N '' -C nuzlocke-deploy -f nuzlocke-deploy
   ```

   Append the public key to the deploy user's `~/.ssh/authorized_keys` on the VPS, pinned to the
   command. The user must be in the `docker` group.

   ```
   restrict,command="/usr/local/bin/nuzlocke-deploy" ssh-ed25519 AAAA… nuzlocke-deploy
   ```

3. In GitHub → Settings → Secrets and variables → Actions:

   | Secret | Value |
   | --- | --- |
   | `DEPLOY_SSH_HOST` | VPS hostname or IP |
   | `DEPLOY_SSH_USER` | the deploy user |
   | `DEPLOY_SSH_KEY` | contents of the private key `nuzlocke-deploy` |
   | `DEPLOY_SSH_KNOWN_HOSTS` | output of `ssh-keyscan -p <port> <host>` |
   | `DEPLOY_SSH_PORT` | only if not 22 |

   | Variable | Value |
   | --- | --- |
   | `NUZLOCKE_HOSTNAME` | the hostname (only for the link on the deployment) |
   | `DEPLOY_ENABLED` | `true`, set last: it is the master switch |

4. Test it: Actions → Release → Run workflow → tick "Deploy". Afterwards every push to `main` deploys.

## Operations

| Task | Command (on the VPS) |
| --- | --- |
| Status | `nuzlocke-deploy status` |
| Deploy latest by hand | `nuzlocke-deploy deploy latest` |
| Roll back | `nuzlocke-deploy deploy sha256:<digest from an older release run>` |
| New compose file from `main` | `nuzlocke-deploy sync-config`, then the next deploy applies it |
| Logs | `cd /opt/nuzlocke-tracker && docker compose logs -f --tail=100` |

### Backup

The database is one SQLite file in the volume `nuzlocke-tracker_nuzlocke-data`. This writes a
consistent copy while the app runs; `backup.ts` keeps the newest 14 in `/data/backups`:

```bash
cd /opt/nuzlocke-tracker
docker compose exec -T nuzlocke bun tools/backup.ts
docker compose cp nuzlocke:/data/backups ./backups      # then copy it off the server
```

To restore, stop the stack, put a copy back as `nuzlocke.db` owned by uid 1000, and start it again:

```bash
docker compose stop
docker run --rm -v nuzlocke-tracker_nuzlocke-data:/data -v "$PWD/backups":/b alpine \
  sh -c 'rm -f /data/nuzlocke.db-*; cp /b/<file>.db /data/nuzlocke.db && chown 1000:1000 /data/nuzlocke.db'
docker compose start
```
