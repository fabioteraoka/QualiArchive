# QUALIARCHIVE POC — DOCKERFILE MULTI-STAGE FOR PRODUCTION DEPLOYMENT
FROM node:20-alpine AS builder

WORKDIR /app

# Install build dependencies
COPY package*.json ./
RUN npm ci

# Copy source code and build production bundle
COPY . .
RUN npm run build

# Production runtime stage
FROM node:20-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

# Copy package files and install only production dependencies
COPY package*.json ./
RUN npm ci --omit=dev

# Copy compiled backend and frontend bundle from builder stage
COPY --from=builder /app/dist ./dist

# Create storage and data persistence directories with proper permissions
RUN mkdir -p /app/storage /app/data && chown -R node:node /app

USER node

EXPOSE 3000

CMD ["node", "dist/server.cjs"]
