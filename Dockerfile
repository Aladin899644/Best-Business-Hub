# Free-tier production image (Cloud Run / Render / Railway).
# Hub is prebuilt here so cold starts never run Vite at runtime.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build:hub && node --check server.js

FROM node:22-alpine
ENV NODE_ENV=production \
    HUB_PREBUILT=1 \
    PORT=8080
WORKDIR /app
COPY --from=build /app ./
# Local storage is ephemeral on free tiers; shared state lives in Firestore.
RUN mkdir -p .cloud-storage/blobs && chown -R node:node /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node", "server.js"]
