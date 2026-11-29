# syntax=docker/dockerfile:1
#
# 360° API image (Node runs the TypeScript sources directly through type stripping).
#   docker build -t 360-api api

FROM node:26.13.1-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src src
USER node
EXPOSE 8787
# Exec form: node is PID 1 and receives SIGTERM to shut down gracefully.
CMD ["node", "src/server.ts"]
