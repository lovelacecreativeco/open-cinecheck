# CineCheck: one Node process and a SQLite file in /app/data (a volume).
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache python3 make g++
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Room for the build on a 1 GB server with swap: Node alone would stop at about half of the memory there is.
RUN NODE_OPTIONS=--max-old-space-size=2048 npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
# BODY_SIZE_LIMIT: a 20 MB spreadsheet (Spreadsheets) or plugin file fits; the server's own default is 512 KB.
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/app/data/cinecheck.db MIGRATIONS_DIR=/app/migrations/sqlite TZ=UTC BODY_SIZE_LIMIT=25M
RUN apk add --no-cache tzdata && mkdir -p /app/data /app/backups && chown node:node /app/data /app/backups
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/migrations ./migrations
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/scripts/reset-admin.mjs ./scripts/reset-admin.mjs
USER node
EXPOSE 3000
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "build"]
