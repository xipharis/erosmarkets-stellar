# The testnet trading bot. Build from the repository root:
#   docker build -f stellar/clients/bot.Dockerfile -t eros-trading-bot .
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app/stellar/clients
COPY stellar/clients/package.json stellar/clients/package-lock.json ./
# With the development packages: tsx runs the TypeScript sources.
RUN npm ci --no-audit --no-fund
COPY stellar/deployments /app/stellar/deployments
COPY stellar/clients/src ./src
COPY stellar/clients/ops ./ops
USER node
CMD ["node", "--import", "tsx", "ops/bot.ts", "run"]
