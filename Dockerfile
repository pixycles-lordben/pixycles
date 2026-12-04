# PIXYCLES: ein Container für Spielserver und Client.
# Bauen:   docker build -t pixycles .
# Starten: docker run -p 8080:8080 pixycles

# ---- Build: Client (Vite) und Server (tsc) ----
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY src ./src
# Commit für die Versionsanzeige (.git ist nicht im Build-Kontext); die GitHub Action setzt ihn
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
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
