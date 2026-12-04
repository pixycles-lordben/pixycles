# PIXYCLES: one container for game server and client.
# Build: docker build -t pixycles .
# Run:   docker run -p 8080:8080 pixycles

# ---- Build: client (Vite) and server (tsc) ----
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY src ./src
# Commit for the version label (.git is not in the build context); the GitHub Action sets it
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
RUN npm run build

# ---- Runtime: only production dependencies and the build output ----
FROM node:26-alpine
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
CMD ["node", "dist/server/main.js"]
