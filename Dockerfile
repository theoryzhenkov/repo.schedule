ARG BUN_VERSION
FROM oven/bun:${BUN_VERSION}-alpine

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY src/ src/
COPY public/ public/
# /data holds the state file (STATE_DB) when a volume is mounted there.
RUN adduser -D appuser && mkdir -p /data && chown appuser /data
USER appuser

EXPOSE 3000
CMD ["bun", "src/index.ts"]
