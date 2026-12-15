# syntax=docker/dockerfile:1
# Backend Production Dockerfile
# Builds the backend and includes frontend static files

FROM node:24-alpine AS deps

# git is needed to install the git dependency (@fullybakedlabs/analytics).
# Build with: --secret id=analytics_token,env=ANALYTICS_READ_TOKEN
RUN apk add --no-cache git

# Install pnpm
RUN corepack enable && corepack prepare pnpm@10.21.0 --activate

WORKDIR /app

# Copy root package files for workspace setup
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml* ./
COPY server/package.json ./server/
COPY client/package.json ./client/

# Install all dependencies
RUN --mount=type=secret,id=analytics_token sh -c 'test -s /run/secrets/analytics_token || { echo "analytics_token build secret is missing or empty (export ANALYTICS_READ_TOKEN)" >&2; exit 1; }; GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.https://x-access-token:$(cat /run/secrets/analytics_token)@github.com/.insteadOf" GIT_CONFIG_VALUE_0="https://github.com/" pnpm install --frozen-lockfile'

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
ARG VITE_UMAMI_SRC
ENV VITE_UMAMI_WEBSITE_ID=$VITE_UMAMI_WEBSITE_ID \
    VITE_UMAMI_SRC=$VITE_UMAMI_SRC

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
