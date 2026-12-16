# ---- build ---------------------------------------------------------------------------
FROM public.ecr.aws/docker/library/node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Tests run in the build so an image with a broken calculation engine is never produced.
RUN npm test && npm run build

# ---- run -----------------------------------------------------------------------------
# The server is bundled into one file, so the image carries no node_modules.
FROM public.ecr.aws/docker/library/node:22-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data \
    RUN_AS=node \
    NODE_OPTIONS=--disable-warning=ExperimentalWarning
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY LICENSE ./
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
# Starts as root only to take ownership of /data, then switches to the "node" user (see server/env.ts).
CMD ["node", "dist/server.js"]
