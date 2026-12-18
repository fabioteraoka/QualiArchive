# QUALIARCHIVE POC — DOCKERFILE MULTI-STAGE FOR PRODUCTION DEPLOYMENT
FROM node:22-alpine AS builder

WORKDIR /app

# Install build dependencies
COPY package*.json ./
RUN npm ci

# Copy source code and build production bundle
COPY . .
RUN npm run build

# Production runtime stage
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV QUALIARCHIVE_HOME=/app/data
ENV LOCAL_ARCHIVE_PATH=/app/data/arquivos
ENV DATABASE_PATH=/app/data/qualiarchive.db
ENV BAILEYS_AUTH_PATH=/app/data/baileys_auth
ENV EXPORTS_PATH=/app/data/exports
ENV BACKUPS_PATH=/app/data/backups

# Copy package files and install only production dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy compiled backend and frontend bundle from builder stage
COPY --from=builder /app/dist ./dist

# Create storage and data persistence directories with proper permissions
RUN mkdir -p /app/data/arquivos /app/data/baileys_auth /app/data/exports /app/data/backups && chown -R node:node /app

USER node

EXPOSE 3000

CMD ["node", "dist/server.cjs"]
