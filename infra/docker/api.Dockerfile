# syntax=docker/dockerfile:1
# D-68: the API as a container — runs on ECS Fargate now and on any container platform (Huawei CCE/CCI) later. No cloud SDK, config from
# environment only. Base image pinned by digest (Node 22.23.5, the version the repository is tested with).
ARG NODE_IMAGE=node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS build
WORKDIR /repo
COPY . .
# Build-time only: an optional extra CA (e.g. a corporate egress proxy) is mounted as a secret for the network steps and never stored.
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -f /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi \
 && corepack enable && corepack prepare pnpm@10.28.0 --activate \
 && pnpm install --frozen-lockfile \
 && pnpm --filter "@hl/api..." build \
 && pnpm --filter @hl/api deploy --prod --legacy /out

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
# Configuration comes only from the environment (validated at start-up; missing or unsafe settings stop the process).
CMD ["node", "dist/main.js"]
