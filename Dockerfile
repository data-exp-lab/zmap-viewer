# The viewer with the synthetic dataset, served by Caddy. See docs/deployment.md.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages packages
RUN npm ci
COPY . .
RUN npm run synth
RUN npm run build -- --base=/viewer/
RUN npm run check-synthetic-build -- dist

FROM caddy:2-alpine
COPY --from=build /app/dist /srv/viewer
