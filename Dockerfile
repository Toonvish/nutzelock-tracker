# syntax=docker/dockerfile:1.7
# Nuzlocke tracker: server + built client in one image, one port (3001).
#
#   docker build -t nuzlocke .
#   docker run -p 3001:3001 -v nuzlocke-data:/data nuzlocke
#
# The SQLite database lives in /data; keep it on a volume across deploys.

ARG BUN_VERSION=1.5.0

# The client bundle is portable JS, so it is always built on the runner's own platform.
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-slim AS client-build
WORKDIR /app
COPY . .
RUN bun run build

# Production dependencies are installed per target platform: libsql is a native module.
FROM oven/bun:${BUN_VERSION}-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3001 \
    NUZLOCKE_DB=/data/nuzlocke.db
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src ./src
COPY tools ./tools
COPY --from=client-build /app/public ./public
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD bun -e "fetch('http://localhost:'+(process.env.PORT||3001)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "src/server.ts"]
