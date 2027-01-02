FROM node:24-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 ca-certificates curl ffmpeg \
  && curl -fsSL --retry 3 https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data && chown node:node /data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.mjs telegram-auth.mjs catalog.mjs esll-id.mjs friends.mjs social.mjs db.mjs party.mjs ytstream.mjs ./
COPY discord/audio.mjs discord/audius-match.mjs discord/audius-source.mjs discord/auth.mjs discord/jam.mjs discord/library.mjs discord/now-playing.mjs discord/preload.mjs discord/router.mjs discord/runtime.mjs discord/session.mjs discord/voice.mjs ./discord/
COPY drizzle ./drizzle
COPY web ./web

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
ENV DATA_DIR=/data

COPY scripts/check-vps.mjs ./scripts/
RUN chmod -R a+rX /app
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
