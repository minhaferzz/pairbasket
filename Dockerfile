# syntax=docker/dockerfile:1

# The JavaScript build is the same on every architecture, so it runs once on the
# build machine's own platform. Only the production install (which includes the
# native better-sqlite3 addon) runs per target platform, which keeps multi-arch
# builds fast instead of emulating the whole build under QEMU.
FROM --platform=$BUILDPLATFORM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json ./shared/package.json
COPY server/package.json ./server/package.json
COPY web/package.json ./web/package.json

# Strict lockfile install: fail the build if package-lock.json is out of sync
# with package.json rather than silently resolving different versions.
# Native addons aren't needed to compile TypeScript or bundle the web app.
RUN npm ci --ignore-scripts

COPY shared ./shared
COPY server ./server
COPY web ./web
# The web build writes its third-party notices (licenses.txt) with these.
COPY scripts ./scripts

RUN npm run build

FROM node:24-alpine AS deps
WORKDIR /app

# Build tools for better-sqlite3, used only when no prebuilt binary matches.
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/package.json
COPY server/package.json ./server/package.json
COPY web/package.json ./web/package.json

# Only what the server runs: its own production dependencies and shared's. The web app is
# served as built files, so its packages (React, the scanner's wasm, icons) stay out.
# Workspaces can get their own node_modules when versions differ; make sure the folders
# exist so the runtime stage can copy them either way.
RUN npm ci --omit=dev --workspace=server --workspace=shared \
  && mkdir -p shared/node_modules server/node_modules

FROM node:24-alpine AS runner
WORKDIR /app

RUN apk add --no-cache su-exec openssl

ENV NODE_ENV=production
ENV PORT=3000
ENV HTTPS_PORT=3443
ENV PUBLIC_HTTPS_PORT=8443
ENV AUTO_TLS=true
ENV DATA_DIR=/data
ENV WEB_DIST_DIR=/app/web/dist
ENV PUID=99
ENV PGID=100

COPY --from=builder /app/package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/shared/node_modules ./shared/node_modules
COPY --from=deps /app/server/node_modules ./server/node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# PairBasket's own license and notice. The bundled packages' notices are in web/dist/licenses.txt,
# and the server's node_modules keep their own license files.
COPY LICENSE NOTICE ./

RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data

VOLUME ["/data"]
EXPOSE 3000 3443

# On the port the server listens on: PORT can be changed when the container is run.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
