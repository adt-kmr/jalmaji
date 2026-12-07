# JalMaji web app (build context: repository root, see docker-compose.yml)
FROM node:20-alpine
WORKDIR /app/web
ENV NODE_ENV=production
COPY web/package*.json ./
RUN npm ci --omit=dev 2>/dev/null || npm install --omit=dev
COPY web/ ./
COPY data/cameroon /app/data/cameroon
RUN mkdir -p data-runtime && chown -R node:node /app
USER node
EXPOSE 3000
CMD ["node", "server.js"]
