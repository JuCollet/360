# syntax=docker/dockerfile:1
#
# Image du site 360° : le site statique Astro servi par nginx.
#   docker build -t 360-web .
# Le contenu du livre est déjà importé dans src/ (npm run import) : la construction n'a pas besoin de livre-360.

FROM node:26.13.1-slim AS build
WORKDIR /site
COPY package.json package-lock.json ./
RUN npm ci
COPY astro.config.mjs tsconfig.json* ./
COPY public public
COPY src src
RUN npm run build

# nginx « unprivileged » : tourne sans root et écoute sur 8080.
FROM nginxinc/nginx-unprivileged:1.31.7-alpine
COPY --chmod=644 nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /site/dist /usr/share/nginx/html
EXPOSE 8080
