# syntax=docker/dockerfile:1
# Aquora web app and worker (one image, PROCESS_ROLE decides). Build context: repository root.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS deps
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33
RUN apk upgrade --no-cache && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /opt/yarn* /usr/local/bin/yarn* /usr/local/bin/corepack
WORKDIR /app/web
ENV NODE_ENV=production DATA_DIR=/data
COPY --from=deps /app/web/node_modules ./node_modules
COPY web/package.json web/app.js web/server.js ./
COPY web/lib ./lib
COPY web/public ./public
COPY web/scripts ./scripts
COPY data/cameroon /app/data/cameroon
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md /app/
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/readyz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]
