# The testnet trading bot

Keeps the prices on eros.markets moving when nobody trades. In each market it buys and sells a few YES or NO tokens on AXIS every 7 to 10 minutes, so that the price swings around a centre. **Stellar testnet only.**

It is separate from the operator: one container, one wallet of its own, no operator keys. It has no web page and opens no port. The operator must be running, because its market maker is the other side of these trades.

## 1. Make a wallet

You need Node 22.12 or newer.

```sh
cd stellar/clients
npm ci
npx tsx ops/bot.ts wallet      # saves the key in ~/.config/eros-stellar/bot.key and prints the address
npx tsx ops/bot.ts fund 600    # free test XLM, swapped for 600 test USDC
npx tsx ops/bot.ts check       # simulates one trade per market, sends nothing
```

`wallet` also writes the address into `stellar/deployments/testnet.json`. The bot refuses to run without that, so do this **before** building the image. Never put the key in a repository, an image or a chat.

## 2. Label its trades in the app first

The app marks trades of the wallets in `"bots"` as "bot", leaves them out of the 24h volume and shows a short notice. Without this the site counts them as ordinary trades. After making a wallet, run `npx tsx ops/manifest.ts` in `stellar/clients`. It copies the list from `stellar/deployments/testnet.json` to `frontend/src/config/public-manifest.json`. Then deploy the app, before the bot starts.

## 3. Deploy on Azure Container Apps

From the repository root. Fill in your own names.

```sh
az acr build -r <registry> -t eros-trading-bot:1 -f stellar/clients/bot.Dockerfile .

az containerapp create -g <resource-group> -n eros-trading-bot \
  --environment <container-apps-environment> \
  --image <registry>.azurecr.io/eros-trading-bot:1 \
  --registry-server <registry>.azurecr.io --registry-identity system \
  --min-replicas 1 --max-replicas 1 --cpu 0.25 --memory 0.5Gi \
  --secrets "bot-secret=$(cat ~/.config/eros-stellar/bot.key)" \
  --env-vars EROS_BOT_SECRET=secretref:bot-secret EROS_BOT_PAUSED=0

az containerapp logs show -g <resource-group> -n eros-trading-bot --follow
```

- **Exactly one replica.** Two would use the same wallet at once and clash.
- **No ingress.** It only makes outgoing calls.
- **Stop any other copy first.** Two bots would push against each other.

The first trade comes about 2 min 45 s after the start. A good log line has `"tx"` and `"filled"` above 0. Single timeouts, `preflight queue full` and `the trade filled nothing` happen now and then, and the bot carries on.

## Running it

| Task | How |
|---|---|
| Pause | set `EROS_BOT_PAUSED=1` |
| Top up | run `fund 600` with the same key while the bot is stopped or paused. It does not top itself up. At this pace we estimate about 40 USDC a day |
| Change settings | edit `stellar/clients/ops/bots.json`, then build and deploy again |

Settings for each market:

| Setting | Meaning |
|---|---|
| `anchor` | where the centre goes. `kraken`: odds from the live BTC price. `manual`: a fixed `chance`. `cpi-nowcast`: the Cleveland Fed's inflation forecast |
| `waitSecs` | shortest and longest wait between trades, in seconds |
| `swing` | how far from the centre it turns round, in ticks (10 ticks are 1 point) |
| `glidePerHour` | how fast the centre may move, in ticks an hour |
| `tradeClaims` | size of one trade |
| `maxClaims`, `dailyUsdc` | most it may hold net, and most it may trade in 24 hours (counted since its start) |

The inflation market's centre of 54% is a chosen level, not an estimate. The forecast suggests about 6% or lower.

It does not trade while a market is restricted or has no price, after a move of over 6 points in 5.5 minutes, when its BTC data is old, or in a market's last day.

Tests: `npm test` in `stellar/clients`.
