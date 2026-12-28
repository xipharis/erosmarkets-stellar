# Stellar testnet runbook

Use Stellar testnet for every step. A new deployment first needs `stellar/scripts/build.sh` and `stellar/scripts/test-external.sh`, which also fetches the Tholos code. Run the commands below from `stellar/clients` after `npm ci` there and `npm install` in `oracle/`. `EROS_DEPLOYMENT` picks the record in `stellar/deployments/` (default `testnet`). Test keys live outside the repository in `~/.config/eros-stellar/<deployment>.keys.json`.

| Task | Command |
|---|---|
| Deploy or resume a deployment | `npx tsx ops/deploy.ts` |
| List a market from `ops/markets/<slug>.json` | `npx tsx ops/list.ts <slug>` |
| Give the app the new addresses | `npx tsx ops/manifest.ts` |
| Run prices, market maker, upkeep and the oracle | `npx tsx ops/operator.ts` |
| Automated test trades that move the prices | [TRADING_BOT.md](TRADING_BOT.md) |
| Explain a failed transaction | `npx tsx ops/why.ts <hash>` |
| Rehearse trades, disputes and claims (dummy markets only) | `npx tsx ops/rehearse.ts <slug> ...` |

**Run one operator per deployment.** Two would sign with the same accounts and reject each other's transactions. It exits when a job is stuck for ten minutes, so run it in a restart loop:

```sh
until npx tsx ops/operator.ts >> operator.jsonl; do sleep 5; done
```

At the start it looks on chain for the last transaction of its keeper and index accounts and waits until that is 90 seconds old. So a restart after a crash takes about two minutes, and a second operator waits and logs why until the first one stops. `EROS_TAKEOVER=1` skips the check. It does not see an operator that has no open market, or two that start in the same moment.

**The market says reduce-only after a jump.** The index moved more than 0.10 in five minutes. The mark, new leverage and mark-based liquidation stop. Check that the move is real, then run `npx tsx ops/monitor.ts <slug> clear`. `restrict` does the opposite by hand.

**No mark price.** The operator is down, or the YES book on AXIS is too thin or too wide. It recovers one to two minutes after prices return.

**The AI panel does not run.** It refuses without all three keys in `.env`. A run without them would record "no answer" on chain.

**One AI model abstains.** The log names the reason: a provider error, or an answer that was not pure JSON. The other two still count, and the committee decides.

**Rent.** Contract storage expires. The operator renews it early; `npx tsx ops/renew.ts` does it once.

## Hosting on Azure

`infra/main.bicep` describes both parts on Azure Container Apps: the app with a public address, and one operator without one. Run these commands from the repository root, with the Azure CLI. They use the files on this computer, committed or not.

```sh
az login
az group create --name eros-markets --location <region>
export EROS_REGISTRY=<a globally unique name, letters and digits> EROS_TAG=$(date +%Y%m%d%H%M)
az acr create --resource-group eros-markets --name $EROS_REGISTRY --sku Basic
az acr build --registry $EROS_REGISTRY --image eros-app:$EROS_TAG --file frontend/Dockerfile .
az acr build --registry $EROS_REGISTRY --image eros-operator:$EROS_TAG --file stellar/clients/Dockerfile .
```

Some subscriptions, such as Azure for Students, may not run `az acr build` and answer `TasksOperationsNotAllowed`. Build here instead. This needs Docker with `buildx`:

```sh
az acr login --name $EROS_REGISTRY
docker buildx build --platform linux/amd64 --push --file frontend/Dockerfile --tag $EROS_REGISTRY.azurecr.io/eros-app:$EROS_TAG .
docker buildx build --platform linux/amd64 --push --file stellar/clients/Dockerfile --tag $EROS_REGISTRY.azurecr.io/eros-operator:$EROS_TAG .
```

**Deploy.** Stop every other operator first. The subshell keeps the secrets out of your shell, the command line and every file:

```sh
( set -a; . ./.env; . frontend/.env.local; set +a
  export EROS_OPERATOR_KEYS=$(cd stellar/clients && npx tsx ops/operator-keys.ts)
  az deployment group create --resource-group eros-markets --parameters infra/main.bicepparam --query properties.outputs.url.value --output tsv )
```

It prints the app's address. Leave out the `EROS_OPERATOR_KEYS` line to deploy only the app; an operator that already runs then stays as it is. For a new version, set a new `EROS_TAG`, build both images and deploy again.

| Secret | Part | Meaning |
|---|---|---|
| `EROS_OPERATOR_KEYS` | operator, required | six keys: `keeper`, `index`, `maker`, `attestor`, `reporter1`, `reporter2`. The operator refuses to start with fewer, others or more |
| `CREDITED_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY` | operator | without all three the AI panel does not run; the rest does |
| `X402_FACILITATOR_API_KEY` | app | without it the paid data for agents is off |

**After listing a market,** build and deploy both again: the images contain the deployment record and the market files.

**The domain.** The site is `eros.markets`, and its other names lead there (`frontend/next.config.ts`): a passkey made on one domain does not work on another. To connect a domain to a new environment:

1. Deploy with `export EROS_DOMAIN=` (empty).
2. Read the values with `az containerapp env show --resource-group eros-markets --name eros-markets --query "[properties.staticIp, properties.customDomainConfiguration.customDomainVerificationId]"`. At the registrar, point `A @` to the address and `CNAME www` to the app's own address, and set `TXT asuid` and `TXT asuid.www` to the verification id.
3. Add both names with `az containerapp hostname add`. Create their certificates with `az containerapp env certificate create --validation-method HTTP` (`CNAME` for `www`), named `eros-markets` and `www-eros-markets`. This can take a few minutes.
4. Deploy again without `EROS_DOMAIN`.

**Check it.** `az containerapp logs show --resource-group eros-markets --name eros-markets-operator --follow` shows one JSON line per event. Azure asks the operator's `/health` every 30 seconds and restarts it when that answers 503:

```json
{"ok":true,"state":"running","lastSuccessSecondsAgo":{"market":12,"oracle":4,"panel":21,"rent":3600}}
```

`ok` means a market cycle finished in the last five minutes. After a start it says `starting` for up to ten minutes, and `stale` comes with status 503.

**Stop the operator.** `az containerapp delete --resource-group eros-markets --name eros-markets-operator`. Deploying again brings it back; the panel's evidence stays in the storage account.

**Replace the key secret.** Deploy again. This changes what the server holds, not which keys the contracts accept. If a key leaks, stop the operator first. `index` is fixed in each market when it is listed, and `attestor` and the reporters in the oracle's trust set, so those need a new trust set and new listings. `keeper` and `maker` are ordinary accounts.
