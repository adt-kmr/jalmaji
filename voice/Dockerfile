# syntax=docker/dockerfile:1
FROM node:22-slim
RUN apt-get update -qq && apt-get install --no-install-recommends -y ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install
COPY . .
RUN npm run build && node dist/agent.js download-files
CMD ["node", "dist/agent.js", "start"]
