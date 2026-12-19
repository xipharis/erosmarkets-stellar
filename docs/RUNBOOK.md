# Stellar testnet runbook

Use Stellar testnet for every step. A new deployment first needs `stellar/scripts/build.sh` and `stellar/scripts/test-external.sh`, which also fetches the Tholos code. Run the commands below from `stellar/clients` after `npm ci` there and `npm install` in `oracle/`. `EROS_DEPLOYMENT` picks the record in `stellar/deployments/` (default `testnet`). Test keys live outside the repository in `~/.config/eros-stellar/<deployment>.keys.json`.

| Task | Command |
|---|---|
| Deploy or resume a deployment | `npx tsx ops/deploy.ts` |
| List a market from `ops/markets/<slug>.json` | `npx tsx ops/list.ts <slug>` |
| Give the app the new addresses | `npx tsx ops/manifest.ts` |
| Run prices, market maker, upkeep and the oracle | `npx tsx ops/operator.ts` |
| Explain a failed transaction | `npx tsx ops/why.ts <hash>` |
| Rehearse trades, disputes and claims (dummy markets only) | `npx tsx ops/rehearse.ts <slug> ...` |

**Run one operator per deployment.** Two would sign with the same accounts and reject each other's transactions. It exits when a job is stuck for ten minutes, so run it in a restart loop:

```sh
until npx tsx ops/operator.ts >> operator.jsonl; do sleep 5; done
```

**The market says reduce-only after a jump.** The index moved more than 0.10 in five minutes. The mark, new leverage and mark-based liquidation stop. Check that the move is real, then run `npx tsx ops/monitor.ts <slug> clear`. `restrict` does the opposite by hand.

**No mark price.** The operator is down, or the YES book on AXIS is too thin or too wide. It recovers one to two minutes after prices return.

**The AI panel does not run.** It refuses without all three keys in `.env`. A run without them would record "no answer" on chain.

**One AI model abstains.** The log names the reason: a provider error, or an answer that was not pure JSON. The other two still count, and the committee decides.

**Rent.** Contract storage expires. The operator renews it early; `npx tsx ops/renew.ts` does it once.
