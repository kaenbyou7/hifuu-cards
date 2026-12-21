# syntax=docker/dockerfile:1
FROM node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS toolchain

# Ship the same patched libraries used by the build, without npm, npx or headers.
# Release builds bypass this stage's cache so signed updates reach each image.
FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS system
RUN apt-get -o APT::Update::Error-Mode=any update \
    && DEBIAN_FRONTEND=noninteractive apt-get --no-install-recommends --with-new-pkgs -y upgrade \
    && apt-get --no-install-recommends -y install libatomic1 libstdc++6 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM system AS manifests
COPY --from=toolchain /usr/local/ /usr/local/
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm install --global --ignore-scripts "$(node -p 'require("./package.json").packageManager')" --no-audit --no-fund

FROM manifests AS production-dependencies
RUN --mount=type=cache,id=hifuu-pnpm,target=/pnpm/store \
    pnpm --filter @hifuu/server... install --prod --frozen-lockfile --store-dir=/pnpm/store

FROM manifests AS builder
RUN --mount=type=cache,id=hifuu-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY . .
RUN pnpm build

FROM system AS runner
COPY --from=toolchain /usr/local/bin/node /usr/local/bin/node
COPY --from=toolchain /usr/local/LICENSE /usr/local/LICENSE
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    APP_ORIGIN=http://127.0.0.1:3080 \
    PORT=3000 \
    DATABASE_PATH=/app/data/gacha.sqlite \
    AVATARS_DIR=/app/data/avatars \
    MEMES_DIR=/app/data/memes \
    SQLITE_TMPDIR=/tmp \
    NODE_OPTIONS="--max-old-space-size=512"

# Only the volume is writable by the application. No recursive chown on startup.
RUN groupadd --gid 1000 node \
    && useradd --uid 1000 --gid node --create-home --shell /usr/sbin/nologin node \
    && install -d -o node -g node -m 0750 /app/data /app/data/avatars /app/data/memes
COPY --from=production-dependencies /app/node_modules ./node_modules
COPY --from=production-dependencies /app/packages/shared/node_modules ./packages/shared/node_modules
COPY --from=production-dependencies /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/server/package.json ./apps/server/
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY LICENSE NOTICE ./

ARG HIFUU_REVISION=local
ARG HIFUU_SOURCE=local
LABEL org.opencontainers.image.title="hifuu-cards" \
      org.opencontainers.image.description="Hifuu Archive self-hosted card game" \
      org.opencontainers.image.licenses="Apache-2.0" \
      org.opencontainers.image.revision="$HIFUU_REVISION" io.hifuu.source="$HIFUU_SOURCE"
ENV HIFUU_REVISION="$HIFUU_REVISION" HIFUU_SOURCE="$HIFUU_SOURCE"
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/ready',{signal:AbortSignal.timeout(3500)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/server/dist/index.js"]
