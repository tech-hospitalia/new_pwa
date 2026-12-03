# syntax=docker/dockerfile:1
# D-68: one template for the three web apps (BFF + UI). Build with --build-arg APP=patient-web|provider-web|admin-web.
# Next.js standalone server; the start-up check (instrumentation.ts, D-51 (6)) refuses unsafe configuration.
ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS build
ARG APP
WORKDIR /repo
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 NEXT_OUTPUT=standalone
# Build-time only: an optional extra CA (e.g. a corporate egress proxy) is mounted as a secret for the network steps and never stored.
RUN --mount=type=secret,id=build_ca,required=false \
    test -n "$APP" \
 && if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi \
 && corepack enable && corepack prepare pnpm@10.28.0 --activate \
 && pnpm install --frozen-lockfile \
 && pnpm --filter "@hl/${APP}..." build \
 && mkdir -p /out \
 && cp -r "apps/${APP}/.next/standalone/." /out/ \
 && mkdir -p "/out/apps/${APP}/.next" \
 && cp -r "apps/${APP}/.next/static" "/out/apps/${APP}/.next/static" \
 && if [ -d "apps/${APP}/public" ]; then cp -r "apps/${APP}/public" "/out/apps/${APP}/public"; fi \
 && ln -s "apps/${APP}/server.js" /out/server.js

FROM ${NODE_IMAGE} AS runtime
ARG APP
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 KEEP_ALIVE_TIMEOUT=65000
WORKDIR /app
COPY --from=build --chown=node:node /out ./
WORKDIR /app/apps/${APP}
USER node
EXPOSE 3000
CMD ["node", "server.js"]
