FROM node:22-bookworm-slim AS builder

# Native toolchain required if better-sqlite3 needs compilation on the target architecture
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json tsconfig.json vite.config.ts index.html firebase-applet-config.json metadata.json ./
RUN npm install --no-audit --no-fund

COPY server.ts ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Build static production web bundle into /app/dist and prune dev-only packages
RUN npm run build && npm prune --omit=dev && npm cache clean --force

FROM node:22-bookworm-slim AS runner

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=builder /app/package.json /app/tsconfig.json /app/firebase-applet-config.json /app/metadata.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/src ./src
COPY --from=builder /app/public ./public

# Writable local working directory for SQLite and optional GCS FUSE mount point
RUN mkdir -p /tmp/otlobha-local /mnt/gcs-data && chmod 777 /tmp/otlobha-local /mnt/gcs-data

ENV NODE_ENV=production \
    DISABLE_VITE=1 \
    PORT=8080 \
    OTLOBHA_DB_PATH=/tmp/otlobha-local/otlobha.db \
    OTLOBHA_SQLITE_JOURNAL_MODE=WAL \
    OTLOBHA_SQLITE_SYNC_INTERVAL_MS=15000

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/api/health/live').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.ts"]
