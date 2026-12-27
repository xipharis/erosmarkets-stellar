<p align="center">
  <img src="docs/assets/eros-logo.svg" alt="Eros Markets logo" width="116" height="116">
</p>

<h1 align="center">Eros Markets</h1>

<p align="center"><b>Long or short real-world event outcomes. Trade on Stellar.</b></p>

<p align="center">
  <a href="https://eros.markets"><img src="https://img.shields.io/badge/live-eros.markets-FF5A36?style=flat-square" alt="Live at eros.markets"></a>
  <a href="https://github.com/xipharis/erosmarkets-stellar/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/xipharis/erosmarkets-stellar/ci.yml?branch=main&style=flat-square&label=tests" alt="Test status"></a>
  <img src="https://img.shields.io/badge/Stellar-testnet-121212?style=flat-square" alt="Stellar testnet">
  <img src="https://img.shields.io/badge/Soroban-Protocol%2030-121212?style=flat-square" alt="Soroban, Protocol 30">
</p>

<p align="center">
  <a href="#key-features">Features</a> &middot;
  <a href="#market">Market</a> &middot;
  <a href="#architecture-and-user-flow">Architecture</a> &middot;
  <a href="#contracts-on-testnet">Contracts</a> &middot;
  <a href="#proof-on-chain">Proof on chain</a> &middot;
  <a href="#quick-start">Quick start</a>
</p>

## Introduction

Eros Markets lets you trade real-world events with leverage on Stellar. You go long or short on an event's YES price through an on-chain order book, and when the event resolves, your position settles against what actually happened.

Here's the problem we kept running into. A YES token pays 1 USDC if the event happens and nothing if it doesn't, so its price is basically the market's probability. Trading that with leverage works fine while the question is still open. But at resolution the price doesn't drift to 0 or 1, it jumps there at once. No liquidator can get in front of that, and a leveraged trader on the wrong side simply can't cover the loss.

So we built around two rules. First, leverage has to come down to `1x` before the jump. Second, whatever losses are still left have to be covered by a reserve that's funded up front. The order book, the margin engine, the reserve and the payouts all live in Soroban contracts.

Every question has **two connected markets**:

- **YES and NO tokens** trade on [AXIS](https://axis.markets), an order book on Stellar. A pair always costs 1 USDC, and the right side pays 1 USDC.
- **A perpetual on the same event** lets you go long or short with less than full collateral, up to 5×. Its index is the event's own YES price on AXIS, so it needs no outside price feed.

**Who it's for:** traders with a view on an event who want size without locking up the full payout, and holders of YES or NO tokens who want to hedge.

> [!NOTE]
> Eros runs on Stellar **testnet** with test USDC and unaudited contracts. [What is real and what is not](#what-is-real-and-what-is-not) lists every part that is simulated.

## Try it now

Open **[eros.markets](https://eros.markets)**, sign in with a passkey, get test USDC in one click and place a trade. There is nothing to install.

Prices refresh about twice a minute. They pause for about two minutes at the start of every hour, while each market closes its hourly accounts; new leveraged positions wait until then.

| Live market | Settled by | Ends | Tokens |
|---|---|---|---|
| **[Will US annual inflation for December 2026 be 3.7% or higher?](https://eros.markets/m/0x538aacb652f44603f27673902eac1fabe374921d355f43fb22d04b69f4d3ed26)** | [US Bureau of Labor Statistics](https://www.bls.gov/cpi/) | 13 Jan 2027, 13:30 UTC | [YES](https://stellar.expert/explorer/testnet/contract/CAFEIII54EOI6WN42DE5WTQET6Y2MTBVQRZYWWIL3S5P5C2Z4UDRKZ2H)&nbsp;·&nbsp;[NO](https://stellar.expert/explorer/testnet/contract/CDDE5YMH7JLQYYJLR3CQMNTO37VNW5F4S5VKLAXP7HP4N7CRH2X6S7EW) |
| **[Will Bitcoin close above $50,000 on 22 January 2027 (UTC)?](https://eros.markets/m/0xccb23aba1623dfa038aaa4659c8d1594937797fbbf04d3031c589ddaf199fda4)** | [Kraken daily close](https://www.kraken.com/prices/bitcoin) | 23 Jan 2027, 00:00 UTC | [YES](https://stellar.expert/explorer/testnet/contract/CDVCXS4HYEBAJO2TUSIQKPFITUJAQZQ6RGYEADFKTM36EPD6HQZDW36M)&nbsp;·&nbsp;[NO](https://stellar.expert/explorer/testnet/contract/CBPNZM7HMHLGCWMJMVCV5KW3Y6UGOND2PAGLJVZCCNWN73K23XN7BDAM) |

## Key Features

**Trading**

- **The order book is fully on-chain**: `999` price ticks from `0.001` to `0.999`, a small bitmap to find the best price fast, first-in-first-out queues at each price, and a hard cap on how much work one match can do.
- **Long or short, up to 5×**: that's the ceiling a market can be listed with. How much you can actually open depends on the price, the calibration, your collateral, the reserve and how close the market is to resolving.
- **Sign in with a passkey**: your face, fingerprint or device PIN opens a smart account on Stellar. No wallet to install, no seed phrase, no fees to pay.
- **Paid data for AI agents**: a bot can buy live odds, or the evidence behind a result, for 0.001 USDC per request over x402.

**Safety**

- **The reserve covers both outcomes**: at every step we check that the reserve could pay out whether the event ends YES or NO. If both ends are covered, every INVALID price in between is covered too.
- **Margin that knows about the deadline**: margin grows as resolution gets closer and as the chance of a sudden jump goes up. Everything rounds against the trader. If the risk parameters are missing or out of date, the market asks for full backing instead of guessing.
- **Leverage winds down on a fixed schedule**: 12.5 hours before the scheduled end, new positions must be fully backed. At 12 hours every account must be. In the last hour you can only reduce. Then trading stops. The full-backing check doesn't need a price, so it still works if the price feed goes quiet.
- **Liquidation tries the gentle options first**: we first try to match two accounts that both need closing, then sell into the book. Only if an account's equity has hit zero do we move the whole thing into the reserve. Thin liquidity on its own is never a reason to take someone's account.
- **Settlement doesn't get stuck**: the oracle's halt and settle calls do a fixed amount of work. Payouts are prepared in small batches afterwards, and each trader claims exactly once. If no result arrives in time, the market settles INVALID at its average index price over the last 24 hours, or at 0.50 if that window is incomplete.

## Market

**Who we're building for first:** active prediction market traders who trade how the odds *move* around a scheduled event, such as a US inflation release, and often get out before the result.

### Why not just buy YES?

Buying YES ties up the full price of every claim. If you expect the odds to go from 50% to 60%, you lock up $50 to make $10. Here is the same $50 at an entry price of 0.50, before funding and premium:

| | Buy YES | 3× long on Eros |
|---|---|---|
| **Claims held** | 100 | 300 |
| **Odds move to 0.60** | +$10 | +$30 |
| **Odds move to 0.40** | −$10 | −$30, and you may be liquidated on the way |

The trade-off is real. Leverage shrinks as the end approaches (3× is only available more than a week out), and your size is limited by the book and the reserve. The table shows the idea, not today's limits: with a 300 USDC reserve per live market, one account can open about 18 claims at 3×. A position of 300 needs a reserve of at least 5,000 USDC.

**Eros is for trading the move before the result. To hold through the result, buy the token.**

### Is there demand?

- **Prediction markets are large**: Polymarket's 2026 volume is [reported at about $38.2 billion](https://predictionnews.com/story/polymarket-2026-volume-hits-38-2-billion-as-roughly-70-of-users-post-losses).
- **Traders have paid for leverage on an event**: on dYdX's TRUMPWIN market, annualised funding went from a default of 10.95% to [above 86% on election night](https://app.blockworks.com/report/leverage-in-predictions-markets).
- **The jump is still an open problem**: a [2026 study](https://arxiv.org/html/2605.10400) replayed one week of Polymarket data. Halting trading before the end cut final-hour liquidations by 80%, but accounts still ended up short at resolution.

### Why Stellar

The YES and NO tokens trade on AXIS, so the perpetual takes its price from a market on the same chain. Collateral is USDC, and a passkey is enough to start.

### How we get to users

1. Run a few testnet markets on scheduled data releases and collect feedback from active traders.
2. Get an audit, calibrate the risk settings on market history, and replace the test resolvers and keys.
3. Only then consider mainnet, starting with low caps.

Trading fees are fixed at zero in the deployed contracts. The risk engine already has the accounting for them, so a later version could use fees to pay for operation and the reserve.

## Architecture and User Flow

<p align="center">
  <img src="docs/assets/architecture/01-system.svg" width="860" alt="Prices flow from the AXIS YES book through the publisher to the engine; orders flow from the app through the Eros book to risk and accounting; the oracle settles the market">
</p>

| Layer | What it does | Where |
| --- | --- | --- |
| Contracts | Match orders, check margin, hold collateral, liquidate and settle | [`stellar/contracts`](stellar/contracts) |
| Operator | Signs index prices from AXIS, quotes liquidity, pushes accounting forward, liquidates and resolves | [`stellar/clients/ops`](stellar/clients/ops) |
| Oracle services | Save the evidence, read the data feed and run the AI panel | [`oracle`](oracle) |
| Trading app | Browse markets, sign in, trade, check your account and serve paid data | [`frontend`](frontend) |
| Reference model | The same economics in exact fractions; the contracts are tested against it | [`reference`](reference) |

Here's what happens over one market's life, from depositing to claiming your payout:

```mermaid
%%{init: {'theme': 'base', 'themeVariables': {'primaryColor': '#121212', 'actorBkg': '#121212', 'actorBorder': '#FF5A36', 'actorTextColor': '#FFFFFF', 'actorLineColor': '#8B949E', 'signalColor': '#8B949E', 'signalTextColor': '#8B949E', 'noteBkgColor': '#FF5A36', 'noteTextColor': '#121212', 'noteBorderColor': '#FF5A36', 'sequenceNumberColor': '#121212'}}}%%
sequenceDiagram
    autonumber
    participant T as Trader
    participant O as Operator
    participant V as eros-vault
    participant E as Engine modules
    participant R as eros-oracle

    rect rgba(139, 148, 158, 0.12)
    Note over T,R: Fund
    T->>V: deposit USDC
    T->>E: allocate to a market
    end

    rect rgba(139, 148, 158, 0.12)
    Note over T,R: Trade
    O->>E: submit_observation (signed AXIS price)
    T->>E: place_order
    E->>E: margin and reserve checks for every fill
    E->>V: commit the new positions
    end

    rect rgba(139, 148, 158, 0.12)
    Note over T,R: Protect
    O->>E: liquidate
    E->>E: pair, then sell into the book, then reserve
    end

    rect rgba(139, 148, 158, 0.12)
    Note over T,R: Resolve
    O->>R: halt_scheduled
    R->>E: freeze the market
    O->>R: report the answer, post a bond
    R->>E: final YES, NO or INVALID
    O->>E: prepare payouts in batches
    end

    rect rgba(139, 148, 158, 0.12)
    Note over T,R: Claim
    T->>E: claim
    V-->>T: USDC
    end
```

<sub>"Engine modules" are `eros-engine`, `eros-trade`, `eros-account` and `eros-keeper`. They keep no state of their own: all of it lives in the vault. More diagrams: [order execution](docs/assets/architecture/02-clob.svg) · [risk engine](docs/assets/architecture/03-risk-engine.svg) · [prices](docs/assets/architecture/04-pricefeed.svg) · [oracle](docs/assets/architecture/05-oracle.svg)</sub>

### How a question gets its answer

| Layer | Decides when | How |
|---|---|---|
| **1. Data feed** | The source has a clear answer | A Chainlink CRE report through the CRE forwarder, plus signatures from pinned reporters |
| **2. AI panel** | The feed is missing or unclear | Three different models read the same saved evidence; until calibrated, a human committee always reviews |
| **3. Dispute** | Someone disagrees | Anyone posts a USDC bond against the proposal, and [Tholos](https://github.com/drydocs/tholos) resolvers vote |

### Built on Stellar

| Part | What we use it for |
|---|---|
| **Soroban, Protocol 30** | Nine Rust contracts, each under the network's 131,072-byte limit |
| **AXIS** | Order book for the YES and NO tokens, and the source of the index price |
| **Circle's testnet USDC** | All collateral, bonds, payouts and payments |
| **OpenZeppelin smart accounts** | Passkey sign-in, through the [Smart Account Kit](https://github.com/stellar/smart-account-kit) |
| **x402** | Pay-per-request data for AI agents |
| **Chainlink CRE and Tholos** | Result reports and bonded disputes |
| **Stellar Wallets Kit** | Varial, xBull, Albedo, LOBSTR and other wallets |

## Mathematical Foundation

**1. Event prices get more volatile near the end**

$$p_t=\mathbb E[Y\mid\mathcal F_t],\qquad \mathbb E\Big[\sum_k\Delta_k^2\ \Big|\ \mathcal F_t\Big]=p_t(1-p_t)$$

The price is the market's best guess of the outcome, and the total amount it still has to move doesn't shrink as time runs out. A month out, that movement is spread over a month. An hour out, it all has to happen in an hour. That's why an ordinary perp can offer the same leverage forever and an event perp can't.

**2. Every account has two possible endings**

With `n` your position in lots and `c` your cash:

$$E_0=c,\qquad E_1=c+1000Q\cdot n,\qquad E(p)=c+1000\cdot n\cdot p_{Wad}$$

`E0` is what you're worth if the event ends NO, `E1` if it ends YES. If both are zero or above, you're fully backed. Checking this doesn't need a price at all.

**3. The reserve has to cover the worst losses on both sides**

Every long has a matching short, so all the money in the market is the reserve plus the traders' balances. Work it through and traders can only be paid more than the market holds if the reserve is smaller than their combined losses. So we check, separately for NO and for YES:

$$R_y\ \ge\ \bar D_y + B\qquad (y=0,1)$$

`R_y` is the reserve's value in outcome `y`, `D̄_y` is the traders' worst-case shortfall, and `B` is what's left in the funding budget. If both endings pass, any INVALID price between them passes too.

**4. The margin formula**

With the chance of an adverse jump `a_adv`, a 1% tolerance `ε`, a liquidation horizon `h` that grows with position size, and your worst-case loss per claim `w` (the price for a long, one minus the price for a short):

$$\epsilon'=\frac{\epsilon-a_{adv}}{1-a_{adv}},\quad k=\sqrt{\frac{1-\epsilon'}{\epsilon'}},\quad \sigma_h=\max\Big(\sqrt{\tfrac{q(1-q)h}{T-t}},\ \sigma_{realized},\ \sigma_{template}\Big)$$

$$MM=\min\big(|x|w,\ |x|(m_{side}+k\sigma_h+s)+\tfrac12\lambda x^2\big),\qquad IM=\min\big(|x|w,\ \max(\gamma MM,\ |x|w/L_{cap})\big)$$

Anything that makes margin bigger rounds up, and anything that makes it smaller rounds down. If the inputs stop making sense (the jump risk is too high, or a number rounds to zero), the engine just asks for full backing. It never divides by your position or your equity, so a zero position can't blow anything up.

What that means in practice, measured for 20 claims at 0.50:

| Time to the end | 30 days | 14 days | 7 days | 3 days | 1 day | under 12 hours |
|---|---|---|---|---|---|---|
| **Most leverage** | 5.0× | 4.0× | 2.9× | 1.9× | 1.1× | 1× |

**5. Units**

Internally, one unit of cash (`Q`) is one USDC atom times 10¹⁸. One lot is 0.001 of a claim and pays exactly `1000·Q` if YES wins, so a fill at tick `t` moves exactly `lots · t · Q`. The contracts count USDC in six decimals, and only the token transfer uses Stellar's seven. Leftover fractions are never rounded up into money you can withdraw. There is no floating point anywhere in the contracts.

**6. What an order is made of**

- **tick**: 1 to 999, and the price is tick / 1000
- **lots**: size in thousandths of a claim
- **epochs**: version numbers on the market and the account, so an old order can never free up margin that belongs to a newer one

The full rules are in the [risk specification](docs/spec/risk_spec.md). Every difference on Stellar is listed in [DELTAS.md](docs/DELTAS.md).

## Sign in with a passkey

The account is an [OpenZeppelin smart account](https://docs.openzeppelin.com/stellar-contracts/accounts/smart-account), a contract on Stellar that obeys one passkey.

- **You sign the action itself.** Before the prompt opens, the app checks that the request is for this account, for exactly the reviewed action, and expires within minutes.
- **You pay no fees.** A contract cannot send transactions, so a throwaway testnet account in the browser sends them. It has no right to move your money.
- **The biggest order fits.** Eight fills at once is the most one order may have, and with a passkey it uses about 75% of the network's compute limit per transaction.

Losing the passkey loses the account; there is no recovery yet. The smart-account client has not had a full public audit.

## Paid data for AI agents

A trading bot can buy a market's live odds, or the evidence behind a result, for 0.001 test USDC per request. It needs a Stellar account with test USDC, but no sign-up and no API key:

1. `GET /api/agent/markets` lists the markets and prices for free.
2. `GET /api/agent/markets/<slug>/odds` or `/evidence` answers HTTP 402 with the price.
3. The bot signs a USDC transfer and asks again. It gets the data and a receipt naming the Stellar transaction.

```bash
cd stellar/clients && npm ci
npx tsx examples/paid-data.ts https://eros.markets
```

The example bot makes a throwaway account, stays under a spending cap, and checks the evidence it bought against the contracts. Payments use [x402](https://developers.stellar.org/docs/build/agentic-payments/x402). The transfer is submitted only after the data has been read, so a failed read is never charged, and old prices are marked `stale`.

## Contracts on testnet

| Contract | Role | Address |
|---|---|---|
| `eros-vault` | custody of every market's money and state | [`CDQGAFZDFV4IWZ4NLOA3FE2NRYCE3MTOO7EZVC2VYORM7OKV2CLAS5N4`](https://stellar.expert/explorer/testnet/contract/CDQGAFZDFV4IWZ4NLOA3FE2NRYCE3MTOO7EZVC2VYORM7OKV2CLAS5N4) |
| `eros-engine` | listing, hourly epochs, halt, settlement | [`CBG6E75B3WGCK4ZIYS365G27SK4KF43OHPWD5NGKVL7J37NSYHCNINMF`](https://stellar.expert/explorer/testnet/contract/CBG6E75B3WGCK4ZIYS365G27SK4KF43OHPWD5NGKVL7J37NSYHCNINMF) |
| `eros-trade` | order book and orders | [`CDEIHNWZNCJRNTE5MKWUARXQEQSB2WST5DXP7Q5BTWECLYDGRS3VDJIK`](https://stellar.expert/explorer/testnet/contract/CDEIHNWZNCJRNTE5MKWUARXQEQSB2WST5DXP7Q5BTWECLYDGRS3VDJIK) |
| `eros-account` | deposits, claims, signed index prices | [`CBITESAYZKXRRADXTR2XKID6UMDGIFYJ3S3OSD4NN7F3SM5J3DP2AWOX`](https://stellar.expert/explorer/testnet/contract/CBITESAYZKXRRADXTR2XKID6UMDGIFYJ3S3OSD4NN7F3SM5J3DP2AWOX) |
| `eros-keeper` | liquidation | [`CA4ECQJUFYMAOPLUHIPTJXOLMLUJSOANEOXLIJBQSQDPCXQBYRWYP454`](https://stellar.expert/explorer/testnet/contract/CA4ECQJUFYMAOPLUHIPTJXOLMLUJSOANEOXLIJBQSQDPCXQBYRWYP454) |
| `eros-lens` | read-only views and previews | [`CC6KCP2E6KGX5NDCW6XN5T7TRSOUCMHIFGCNFYMKTUCMFFUAERW5UEJ2`](https://stellar.expert/explorer/testnet/contract/CC6KCP2E6KGX5NDCW6XN5T7TRSOUCMHIFGCNFYMKTUCMFFUAERW5UEJ2) |
| `eros-native` | YES/NO tokens | [`CDS32JRHGTWALZFYSFVKEUMCEZHBQXTV32Y5ALM4KZFLKJHALFA7AXNA`](https://stellar.expert/explorer/testnet/contract/CDS32JRHGTWALZFYSFVKEUMCEZHBQXTV32Y5ALM4KZFLKJHALFA7AXNA) |
| `eros-oracle` | listings, evidence and the final answer | [`CBW3AQSEI74LKEZDKHSWW5CRMU63PUHIX7SJ6WHGUJ6QOHD5NI5G7GC4`](https://stellar.expert/explorer/testnet/contract/CBW3AQSEI74LKEZDKHSWW5CRMU63PUHIX7SJ6WHGUJ6QOHD5NI5G7GC4) |
| `eros-venue` | bonded proposals and disputes (Tholos adapter) | [`CCNV26WZG6PZ6QXCUUQBAQ3CRZLA5IM6LLN3YPTHMHG7OCIMFFEIQJQB`](https://stellar.expert/explorer/testnet/contract/CCNV26WZG6PZ6QXCUUQBAQ3CRZLA5IM6LLN3YPTHMHG7OCIMFFEIQJQB) |

Each perpetual is a market inside these contracts, not a contract of its own. Before it asks for a signature, the app checks that each address still runs the reviewed code hash in [`public-manifest.json`](frontend/src/config/public-manifest.json). Deployment transactions are in [`stellar/deployments`](stellar/deployments).

## Proof on chain

Every link below is a real transaction on Stellar testnet.

### Two complete settlements

Both dummy markets ended on 25 December 2026 and ran from the halt to paid claims. In B we sent a wrong first report on purpose, to show a dispute correcting it.

| Step | A: settled YES | B: disputed, then settled NO |
|---|---|---|
| Trading halts at the scheduled end | [`d5e81ef1…`](https://stellar.expert/explorer/testnet/tx/d5e81ef15e37035c0cb17f37c9da5f74cf6b301a6e29a57cc73b578da0a63079) | [`3b23a952…`](https://stellar.expert/explorer/testnet/tx/3b23a952d8ad25610e800ee03e8b4bd586f920d45e2bd2b63cfea29345942026) |
| Layer 1 reports an answer | [`5db029f7…`](https://stellar.expert/explorer/testnet/tx/5db029f75ae00286f9d64b64c4872c4a82a55dc2e615e768e61e1a63af3403ca) | [`f94ac8a9…`](https://stellar.expert/explorer/testnet/tx/f94ac8a9cb01500309e4ecbb00e631933df85043040b96f69db11b70c6835740) |
| It is posted with a USDC bond | [`8d208724…`](https://stellar.expert/explorer/testnet/tx/8d208724efb661ff65dc9ec2f1c902087554e2292a8982ec5f523c57bc1745b3) | [`92adb27f…`](https://stellar.expert/explorer/testnet/tx/92adb27fe4f3edc2e3a4ca5a0d057d9b12db308378bd7840a7536fcde9d0c8e6) |
| Someone disputes it | – | [`d1e51bd7…`](https://stellar.expert/explorer/testnet/tx/d1e51bd73cc6d7b2382d005433cb8b855240f804dc35cfe462a26764ec5f97e1) |
| Resolvers vote and the answer is rejected | – | [`7a32b3e3…`](https://stellar.expert/explorer/testnet/tx/7a32b3e3e4ab70032c0c6919e972c56d89e0fe3abcf5b4c03906b030bf4bb947) |
| The committee proposes the right answer | – | [`b00d2732…`](https://stellar.expert/explorer/testnet/tx/b00d2732c6250fa11697a3c133aec57ac607d63ff3ccf4f6ee33be57df322da1) |
| The answer becomes final | [`4a74220b…`](https://stellar.expert/explorer/testnet/tx/4a74220bb6d65a9a4a4e26df69d638d5e3d6527513f4ac0fedc4331f2117a35a) | [`89742124…`](https://stellar.expert/explorer/testnet/tx/89742124ff58b82883d9bd96a8b4ce24cc0b734ff1b2ce724d79c13ec948b9d7) |
| Payouts are computed and claims open | [`8504a024…`](https://stellar.expert/explorer/testnet/tx/8504a024ed13ed09fc964e6117c827cb9f74baf677d41d59fa0205a3c776d2f7) | [`07cf9839…`](https://stellar.expert/explorer/testnet/tx/07cf98392a41dee0c0b910cd73ffbbe2867e945584f4315106f55c3e6ad55bbe) |
| The market maker claims its perp payout | [`dc85dcb8…`](https://stellar.expert/explorer/testnet/tx/dc85dcb8cd8de994cedfcf889170dc33f00d71668becea4ddd79b0406f9686f8) | [`4edaec7b…`](https://stellar.expert/explorer/testnet/tx/4edaec7bd12453c19b18394d6183684287cd616a578d4f4fa807209a6ef50771) |
| A holder redeems YES and NO tokens | [`d14e4075…`](https://stellar.expert/explorer/testnet/tx/d14e4075bbd3a9355ed714580d3399aaf526470208568d09521d74348cea4881) | [`671ef404…`](https://stellar.expert/explorer/testnet/tx/671ef40424c794305e6bb3aaac637e310d8fda7ac845e4252ec9aae9ba5c6d91) |

The market maker's claims paid 56.71 USDC in A and 60.18 USDC in B, out of 216.30 and 90.00 USDC owed to all perp accounts. The market maker, disputer, committee and resolvers are our own test accounts. The INVALID ending has not been shown on these contracts yet.

### Trades and payments

<details>
<summary><b>A test wallet, from deposit to withdrawal</b></summary>

From one run of `npm run test:live`, which trades with a new test account through the app's own code:

| Action | Transaction |
|---|---|
| Buy test USDC with test XLM | [`02b973bb…`](https://stellar.expert/explorer/testnet/tx/02b973bb9b402350f96307315a17aba5e4b2ed730d8f9a9691ee59b655fea7b7) |
| Deposit collateral | [`4f1da67a…`](https://stellar.expert/explorer/testnet/tx/4f1da67acba91e378be4bd17528a39125ca9496c68033230756b06a3cda573b9) |
| Open a leveraged position | [`bdf4344e…`](https://stellar.expert/explorer/testnet/tx/bdf4344e66d3bd7e2c1e7580f7a1f3b6944b7e88fafea8143b4c5a9d95d0e31f) |
| Close it | [`c9006742…`](https://stellar.expert/explorer/testnet/tx/c9006742de6a20b438d68f2b117ba3acb55cd2366216729e21bf723408ac84db) |
| Withdraw | [`74b00ee9…`](https://stellar.expert/explorer/testnet/tx/74b00ee914f173af1e3dd5fd57437bd2947b7ef0dd01569f72d5acd656960e44) |
| Redeem YES and NO pairs for USDC | [`36717076…`](https://stellar.expert/explorer/testnet/tx/36717076a98b179e985634d843ba4545c5273cdb542706f3ce8a29ea028bf14c) |

</details>

<details>
<summary><b>A passkey account, from deposit to withdrawal</b></summary>

One full run by [a passkey account](https://stellar.expert/explorer/testnet/contract/CAFJQUPYKI6JQQ2NACBLSSDXBY3BAWBPUHVODXGQ2W344CUEHW7OMS3S): deposit [`9871d7c4…`](https://stellar.expert/explorer/testnet/tx/9871d7c4db3e9220bca6ad4de43219b5d8bc31f47c7ea8fec3793612a85c2fe8), buy YES on AXIS [`ff5f3785…`](https://stellar.expert/explorer/testnet/tx/ff5f3785dfdb0ace4d55a2b1cc0f88156d4bafa16cae8a408a319ae5d8903a87), open a leveraged position [`3a53adf1…`](https://stellar.expert/explorer/testnet/tx/3a53adf108b472d96da79e37084bce2c112586bfa86a542f16a2945904fa52b5), close it [`461624a5…`](https://stellar.expert/explorer/testnet/tx/461624a5244421bd31de007e9ac239757f2954a2d1a151c03c505d3ef3d7928c), withdraw [`36f10686…`](https://stellar.expert/explorer/testnet/tx/36f10686848bb203e9f7689e13b24a57ccceca7625880cbedb5e2586fb9074ad).

</details>

<details>
<summary><b>An AI agent buying data</b></summary>

Real payments: live odds [`cfdb8235…`](https://stellar.expert/explorer/testnet/tx/cfdb8235aa056ac7e97eb7c7265502519ec1430dd1ff5f5a3df9060598ada77a), evidence for a disputed result [`3b16b796…`](https://stellar.expert/explorer/testnet/tx/3b16b796ad22ed1383f89590c0048c10e64fed7d59c1d9f3bad7c9bd4220f569).

</details>

## What is real and what is not

| Part | State |
|---|---|
| Trading, margin, liquidation, YES/NO tokens on AXIS | Real contracts and transactions on testnet |
| Questions | Two real ones (US inflation, Bitcoin) with test money. Three dummies about Stellar's own ledger, used to rehearse |
| Layer 1 | Uses Chainlink's **mock** testnet forwarder, which checks no Chainlink signatures. Our own reporter keys stand in for the network |
| Layer 2 | Real model answers and signatures. Calibration is a placeholder, so it never settles alone |
| Layer 3 | Real Tholos code (unaudited upstream) with **our own** test resolvers |
| Risk settings | A synthetic test profile, not calibrated on market history |
| Operator | One process run by the team on Azure. If it stops, prices stop. The server holds six of the 23 test keys ([runbook](docs/RUNBOOK.md#hosting-on-azure)). The market maker is ours |
| Audit | None |

## Quick Start

### Run the app

Needs only [Node.js](https://nodejs.org) 22.12 or newer.

```bash
git clone https://github.com/xipharis/erosmarkets-stellar.git
cd erosmarkets-stellar
./demo.sh        # then open http://localhost:3100
```

No keys or configuration. Use a passkey, the built-in test wallet or any Stellar wallet, and trade against the contracts already on testnet. The hosted operator moves the prices for a local app too; [the runbook](docs/RUNBOOK.md) explains how to run your own and how to deploy on Azure.

### Run the checks

| Command | What it checks |
|---|---|
| `cd stellar && cargo test --workspace --release` | contracts, risk engine, order book, parity with the baseline scenarios |
| `cd stellar && scripts/build.sh` | builds each contract under the network's 131,072-byte limit |
| `cd stellar && scripts/test-external.sh` | our built contracts against the real AXIS, Chainlink forwarder and Tholos code |
| `reference/check.sh` | the exact-fraction Python model, and that Rust's expected values come from it |
| `cd oracle && bun install && bun test` | evidence snapshot, feed rules, AI panel |
| `cd stellar/clients && npm ci && npm test` | operator rules, AXIS book, signatures (run the oracle row first: it installs packages these tests use) |
| `cd frontend && npm ci && npm test && npm run build` | the app |
| `cd frontend && npm run test:live` | the app's own code trading on testnet with a throwaway account |

The contracts need Rust (the version in [`rust-toolchain.toml`](stellar/rust-toolchain.toml) installs itself) and the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) to build. The reference model needs Python 3.15 and the oracle services [Bun](https://bun.sh).

Environment variables: the demo needs none. [`frontend/.env.example`](frontend/.env.example) lists the app's optional ones, including the two `X402_` settings for paid data, and [`.env.example`](.env.example) the AI panel's three model keys.

## Team

<table>
  <tr>
    <td align="center"><a href="https://github.com/xipharis"><img src="https://github.com/xipharis.png?size=160" width="80" alt=""><br><b>@xipharis</b></a></td>
    <td align="center"><a href="https://github.com/Okheer"><img src="https://github.com/Okheer.png?size=160" width="80" alt=""><br><b>@Okheer</b></a></td>
  </tr>
</table>

## License

[MIT](LICENSE). Third-party code is credited in [THIRD_PARTY.md](THIRD_PARTY.md).

<p align="center"><i>Built with ❤️ by Eros Markets, on Stellar</i></p>
