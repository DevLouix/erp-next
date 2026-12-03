# Platform API + unified dashboard.
FROM node:22-bookworm-slim

# Prisma needs OpenSSL; ca-certificates for TLS to the identity provider.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable && corepack prepare pnpm@10 --activate || npm install -g pnpm@10

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile --prod=false && pnpm prisma generate

COPY tsconfig.json vite.config.ts index.html server.ts ./
COPY src ./src
RUN pnpm run build

ENV NODE_ENV=production
ENV SERVE_STATIC=true
ENV PORT=3000
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=5s --start-period=45s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || '3000') + '/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Apply migrations before serving so a fresh database is always ready.
CMD ["sh", "-c", "until ./node_modules/.bin/prisma migrate deploy; do echo 'Waiting for database migrations...'; sleep 3; done && exec ./node_modules/.bin/tsx server.ts"]
