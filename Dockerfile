# syntax=docker/dockerfile:1
#
# 360° site image: the static Astro site served by nginx.
#   docker build -t 360-web .
# The book content is already imported into src/ (npm run import): the build does not need livre-360.

FROM node:26.13.1-slim AS build
WORKDIR /site
COPY package.json package-lock.json ./
RUN npm ci
COPY astro.config.mjs tsconfig.json books.json ./
COPY public public
COPY src src
COPY scripts/legacy-redirects.mjs scripts/
RUN npm run build

# Unprivileged nginx: runs without root and listens on 8080.
FROM nginxinc/nginx-unprivileged:1.31.7-alpine
COPY --chmod=644 nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build --chmod=644 /site/legacy-redirects.conf /etc/nginx/legacy-redirects.conf
COPY --from=build /site/dist /usr/share/nginx/html
EXPOSE 8080
