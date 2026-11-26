# device-analytics: trackable redirect link + analytics pages.
# node:sqlite needs Node >= 22.13; dependencies are pure JS, so alpine works.
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# IP → city database (~127 MB, DB-IP Lite, CC BY 4.0), baked into the image.
# Rebuild the image monthly to refresh it. A failed download doesn't fail the build:
# the server still runs, clicks just get no IP location.
COPY scripts ./scripts
RUN node scripts/update-geo.js || echo "geo download failed; continuing without IP location"

COPY . .

# SQLite data lives on a volume so it survives redeploys. Mount a volume at /data.
ENV PORT=5050 \
    DB_PATH=/data/links.db
RUN mkdir -p /data
VOLUME /data

EXPOSE 5050
CMD ["node", "--no-warnings", "server.js"]
