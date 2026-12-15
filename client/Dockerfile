# syntax=docker/dockerfile:1
# Frontend Production Dockerfile
# Builds the React app and outputs static files

FROM node:20-alpine AS builder

# git is needed to install the git dependency (@fullybakedlabs/analytics).
# Build with: --secret id=analytics_token,env=ANALYTICS_READ_TOKEN
RUN apk add --no-cache git

# Install pnpm
RUN corepack enable && corepack prepare pnpm@10.21.0 --activate

WORKDIR /app

# Copy package files
COPY package.json pnpm-lock.yaml ./

# Install dependencies
RUN --mount=type=secret,id=analytics_token sh -c 'test -s /run/secrets/analytics_token || { echo "analytics_token build secret is missing or empty (export ANALYTICS_READ_TOKEN)" >&2; exit 1; }; GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="url.https://x-access-token:$(cat /run/secrets/analytics_token)@github.com/.insteadOf" GIT_CONFIG_VALUE_0="https://github.com/" pnpm install --frozen-lockfile'

# Copy source code
COPY . .

# Build the app (creates dist/ folder)
RUN pnpm build

# The output will be in /app/dist
# This stage just builds - backend will serve these files
