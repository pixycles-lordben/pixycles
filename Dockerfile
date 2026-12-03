# PIXELCYCLES: ein Container für Spielserver und Client.
# Bauen:   docker build -t pixelcycles .
# Starten: docker run -p 8080:8080 pixelcycles

# ---- Build: Client (Vite) und Server (tsc) ----
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY src ./src
RUN npm run build

# ---- Laufzeit: nur Produktionsabhängigkeiten und das Gebaute ----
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
