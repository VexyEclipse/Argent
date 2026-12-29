# syntax=docker/dockerfile:1
# Argent's web version as a small web server image.
#   docker build -t argent .
#   docker run -d -p 8090:8080 argent

# The build always runs on the machine doing the building: its output is plain files,
# the same for every processor type.
FROM --platform=$BUILDPLATFORM node:22-slim AS build
WORKDIR /app
# The desktop shell isn't part of the web version, so its engine isn't downloaded.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src
# Source maps are half the size of dist/ and aren't needed to run it.
ARG ARGENT_REVISION
RUN npm run build && find dist -name '*.map' -delete

# nginx running as an ordinary user, on port 8080.
FROM nginxinc/nginx-unprivileged:alpine
LABEL org.opencontainers.image.title="Argent" \
      org.opencontainers.image.description="Argent, a frontend for Jellyfin: the web version" \
      org.opencontainers.image.source="https://github.com/VexyEclipse/Argent"
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chmod=755 docker/40-argent-config.sh /docker-entrypoint.d/40-argent-config.sh
COPY --from=build --chown=nginx:nginx /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
