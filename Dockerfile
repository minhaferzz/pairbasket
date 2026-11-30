# syntax=docker/dockerfile:1

FROM node:24-alpine AS builder
WORKDIR /app

# Build tools needed for better-sqlite3 native addon on amd64 & arm64
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json tsconfig.base.json ./
COPY shared/package.json ./shared/package.json
COPY server/package.json ./server/package.json
COPY web/package.json ./web/package.json

# Strict lockfile install: fail the build if package-lock.json is out of sync
# with package.json rather than silently resolving different versions.
RUN npm ci

COPY shared ./shared
COPY server ./server
COPY web ./web

RUN npm run build

# Prune dev dependencies for lean production image
RUN npm prune --omit=dev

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
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/package.json ./server/package.json
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/web/dist ./web/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data

VOLUME ["/data"]
EXPOSE 3000 3443

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server/dist/index.js"]
