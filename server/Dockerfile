# Backend Production Dockerfile
# Builds the backend and includes frontend static files

FROM node:24-alpine AS deps

# Install pnpm
RUN corepack enable && corepack prepare pnpm@10.21.0 --activate

WORKDIR /app

# Copy root package files for workspace setup
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml* ./
COPY server/package.json ./server/
COPY client/package.json ./client/

# git + a read-only token: @fullybakedlabs/analytics is installed from a private GitHub repo.
# The token is only in this stage's build, never in the final image.
RUN apk add --no-cache git
ARG ANALYTICS_READ_TOKEN
# Install all dependencies
RUN GIT_CONFIG_COUNT=3 \
    GIT_CONFIG_KEY_0="url.https://x-access-token:${ANALYTICS_READ_TOKEN}@github.com/.insteadOf" GIT_CONFIG_VALUE_0="https://github.com/" \
    GIT_CONFIG_KEY_1="url.https://x-access-token:${ANALYTICS_READ_TOKEN}@github.com/.insteadOf" GIT_CONFIG_VALUE_1="ssh://git@github.com/" \
    GIT_CONFIG_KEY_2="url.https://x-access-token:${ANALYTICS_READ_TOKEN}@github.com/.insteadOf" GIT_CONFIG_VALUE_2="git@github.com:" \
    pnpm install --frozen-lockfile

# ===== Frontend Builder =====
FROM node:24-alpine AS frontend-builder

RUN corepack enable && corepack prepare pnpm@10.21.0 --activate

WORKDIR /app/client

# Copy frontend dependencies from deps stage
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/client/node_modules ./node_modules

# Copy frontend source
COPY client/ ./

# Umami analytics (public values, baked into the bundle at build time)
ARG VITE_UMAMI_WEBSITE_ID
ARG VITE_UMAMI_HOST
ENV VITE_UMAMI_WEBSITE_ID=$VITE_UMAMI_WEBSITE_ID \
    VITE_UMAMI_HOST=$VITE_UMAMI_HOST

# Build frontend (creates dist folder)
RUN pnpm build

# ===== Backend Builder =====
FROM node:24-alpine AS backend-builder

RUN corepack enable && corepack prepare pnpm@10.21.0 --activate

WORKDIR /app/server

# Copy backend dependencies from deps stage
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/server/node_modules ./node_modules

# Copy backend source
COPY server/ ./

# Build backend TypeScript
RUN pnpm build

# ===== Production Runner =====
FROM node:24-alpine AS runner

RUN corepack enable && corepack prepare pnpm@10.21.0 --activate

WORKDIR /app

# Copy node_modules from deps stage
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/server/node_modules ./server/node_modules

# Copy built backend
COPY --from=backend-builder /app/server/dist ./server/dist
COPY --from=backend-builder /app/server/package.json ./server/

# Copy frontend built assets to where backend expects them
COPY --from=frontend-builder /app/client/dist ./client/dist

# Copy data files (card deck)
COPY server/src/data ./server/dist/data

WORKDIR /app/server

# Don't run as root
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nodejs && \
    chown -R nodejs:nodejs /app

USER nodejs

# Expose port
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

# Start the server
CMD ["node", "dist/index.js"]
