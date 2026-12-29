# OmniTrading Dockerfile
# Lightweight, non-root container for running OmniTrading locally or in self-hosted environments.

FROM node:20-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
# Copy scripts and source for building
COPY scripts ./scripts
COPY src ./src

# Install dependencies and build minified frontend bundle
RUN npm ci --ignore-scripts && \
    node scripts/patch-vela.cjs && \
    npx esbuild src/main.ts --bundle --format=iife --target=es2022 --minify --outfile=dist/app.js

# Production runner image
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8787
ENV OMNI_CONFIG_DIR=/app/.config/omni-trading

# Copy files (install production-only runtime deps cleanly)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=builder /app/dist ./dist
COPY server ./server
COPY indicators ./indicators
COPY sounds ./sounds
RUN mkdir -p custom-indicators /app/.config/omni-trading && \
    chown -R node:node custom-indicators /app/.config/omni-trading
COPY index.html connected.html omni-icon.svg ./
COPY LICENSE NOTICE THIRD_PARTY_NOTICES ./

# Run as non-root user
USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/omni-server.mjs"]
