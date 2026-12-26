# The operator, for any Docker host. Build from the repository root:
#   docker build -f stellar/clients/Dockerfile -t eros-operator .
# .dockerignore lets in only the folders copied below, so no key or .env file can reach a layer.
FROM oven/bun:1.3.13@sha256:87416c977a612a204eb54ab9f3927023c2a3c971f4f345a01da08ea6262ae30e AS oracle
WORKDIR /app/oracle
COPY oracle/package.json oracle/bun.lock ./
RUN bun install --frozen-lockfile --production

FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS clients
WORKDIR /app/stellar/clients
COPY stellar/clients/package.json stellar/clients/package-lock.json ./
# With the development packages: tsx runs the TypeScript sources.
RUN npm ci --no-audit --no-fund

FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
# Empty on purpose: the operator then asks for its keys by name instead of making new ones.
ENV NODE_ENV=production EROS_OPERATOR_KEYS=
WORKDIR /app/stellar/clients
COPY --from=oracle /app/oracle/node_modules /app/oracle/node_modules
COPY --from=clients /app/stellar/clients/node_modules ./node_modules
COPY oracle/package.json /app/oracle/
COPY oracle/src /app/oracle/src
COPY stellar/deployments /app/stellar/deployments
COPY stellar/clients/package.json ./
COPY stellar/clients/src ./src
COPY stellar/clients/ops ./ops
# The AI panel keeps its evidence here, the only folder the operator writes to. Mount a volume to keep it.
RUN install -d -o node -g node /app/stellar/artifacts/panel
USER node
# One process, without npx in between, so that it receives SIGTERM itself.
CMD ["node", "--import", "tsx", "ops/operator.ts"]
