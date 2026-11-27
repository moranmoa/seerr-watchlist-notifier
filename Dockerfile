FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=5056

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public

# Runs as root so a bind-mounted ./data folder (created by Docker as root) is writable.
RUN mkdir -p /data
VOLUME /data
EXPOSE 5056

HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:5056/health || exit 1
CMD ["node", "src/index.js"]
