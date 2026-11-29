# syntax=docker/dockerfile:1
#
# Image de l'API 360° (Node exécute directement le TypeScript par effacement des types).
#   docker build -t 360-api api

FROM node:26.13.1-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src src
USER node
EXPOSE 8787
# Forme tableau : node est le PID 1 et reçoit SIGTERM pour s'arrêter proprement.
CMD ["node", "src/serveur.ts"]
