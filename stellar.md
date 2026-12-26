# Stellar Full Orbit 2026

## 2026 Engineering Overview

*A year of shipping, tooling, and new capabilities to use in the port.*

Look at where Stellar started 2026, then look at where it is now. In one year the network shipped six protocol upgrades, real-world assets on Stellar grew from about $785 million to more than $5 billion, and monthly payment volume went from $1.8 billion in January to $18.5 billion in October. Along the way builders got zero-knowledge proofs, smart-account delegation, agent payments, new stablecoins, three cross-chain rails and a much bigger toolbox.

Use the capabilities shipped across 2026 as a practical reference for this Stellar build. The goal is to deliver a complete, working project that combines the relevant tracks from the ecosystem where useful.

## The '26 Mixtape

Twelve months, a lot of new tracks. Here is what landed on Stellar this year:

- **Six protocol upgrades.** X-Ray, Yardstick, Zipper, Adapter, Protocol 29 and Bell brought ZK-friendly cryptography, delegated auth for smart accounts, faster ledgers and post-quantum signature verification.
- **Real assets, at scale.** Tokenized funds and treasuries on Stellar passed $5 billion, with new launches like SAFO, SWEEP and JQQQ.
- **New dollars.** USDT0, USDe, MGUSD and YLDS joined USDC, EURC and PYUSD.
- **Stellar got connected.** Axelar, Circle CCTP and LayerZero went live, so assets and messages now move to and from other chains.
- **Agents got wallets.** x402 and MPP payments are live on mainnet, and the Stellar CLI has commands built for AI agents.
- **Privacy got real tools.** An audited Confidential Tokens library, the Stellar Private Payments preview, and verifiers for Noir and RISC Zero proofs.
- **Better data.** RedStone, Pyth and Chainlink joined Reflector as price oracles.
- **More to plug into.** Curve, Sushi, AXIS, Zenex and Templar launched, and Blend shipped v2.1.
- **Smoother building.** Smart Account Kit, OpenZeppelin Contracts v0.8, Stellar Registry, Scaffold Stellar, and AI dev tools like Stellar Skills and the Raven MCP server.
- **Wider reach.** Freighter became Varial, and MetaMask made Stellar a default network.

## Build Objective

Build a usable Stellar application, DeFi tool, agent, game, developer tool, or integration that combines one or more of the ecosystem capabilities described below. Keep the implementation, documentation, configuration, and verification in the public source repository.

Include contract IDs or transaction hashes where applicable so the deployed Stellar behavior can be independently verified. Document setup, environment variables without secrets, and the one command that starts the demo.

## Delivery Criteria

The result is scored out of 100 across four areas. Working, verifiable behavior takes priority over claims.

- **Working product - 30 points.** The project builds and runs, and its implemented behavior matches the README.
- **Innovation - 25 points.** The project introduces a useful new Stellar capability or a meaningful twist on an existing idea.
- **Market fit - 25 points.** The project identifies a clear audience and provides a practical use case for it.
- **Code quality - 20 points.** The implementation is maintainable, testable, and trustworthy to another developer.

Anything that cannot be confirmed is incomplete. Be explicit about unfinished or mocked behavior. Ties favor the higher Working product score.

## Porting Deadline

**December 29, 2026**

Everything that shipped on Stellar in 2026, with the docs to build on it.

New to Stellar? Start with the [Stellar docs](https://developers.stellar.org/), install the CLI, and give your AI assistant the Stellar Skills.

Build against Protocol 30. Mainnet and testnet both run Protocol 30 "Bell". Use Stellar CLI 30.0.1, Soroban Rust SDK 30.0.0 and JavaScript SDK 17.4.0 (Node 22.12 or later). Current versions are always listed at <https://developers.stellar.org/docs/networks/software-versions>.

## Protocol: Six Upgrades in One Year

- **Protocol 25 "X-Ray"** (January): BN254 and Poseidon host functions for verifying ZK proofs on-chain - [X-Ray Protocol 25 Upgrade Guide](https://stellar.org/blog/developers/stellar-x-ray-protocol-25-upgrade-guide)
- **Protocol 26 "Yardstick"** (May): contracts can create trustlines and accounts, precise TTL control, more BN254 math - [Yardstick Protocol 26 Upgrade Guide](https://stellar.org/blog/foundation-news/stellar-yardstick-protocol-26-upgrade-guide)
- **Protocol 27 "Zipper"** (July): delegated authentication for smart accounts - [Zipper Protocol 27 Upgrade Guide](https://stellar.org/blog/foundation-news/stellar-zipper-protocol-27-upgrade-guide)
  - [Delegate auth example contract](https://developers.stellar.org/docs/build/smart-contracts/example-contracts/delegate-auth)
- **Protocol 28 "Adapter"** (September): faster ledgers, one-update upgrades for a fleet of contracts, sparse maps - [Adapter Protocol 28 Upgrade Guide](https://stellar.org/blog/developers/adapter-protocol-28-upgrade-guide)
- **Protocol 30 "Bell"** (November): muxed contract addresses, ML-DSA post-quantum signature verification, millisecond timestamps - [Bell Protocol 30 Upgrade Guide](https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide)

Additional resources:

- [All protocol upgrades](https://stellar.org/protocol-upgrades)
- [Live network limits](https://lab.stellar.org/network-limits)

## Smart Accounts and Passkeys

- [Smart wallets guide](https://developers.stellar.org/docs/build/guides/contract-accounts/smart-wallets)
- [Smart Account Kit](https://github.com/stellar/smart-account-kit): TypeScript client for OpenZeppelin smart accounts, passkeys and multiple signers with spending-limit policies.
- [OpenZeppelin Relayer](https://developers.stellar.org/docs/tools/openzeppelin-relayer): sponsored fees through the Channels service.
- [Passkey Guestbook tutorial](https://developers.stellar.org/docs/build/apps/guestbook): the fastest route to a seedless demo.

The smart-account client kits have not completed a public audit yet. Keep demos on testnet or at small value.

## Agent Payments

- [x402 on Stellar](https://developers.stellar.org/docs/build/agentic-payments/x402)
- [x402 Facilitator](https://developers.stellar.org/docs/build/agentic-payments/x402/built-on-stellar)
- [MPP (Machine Payments Protocol)](https://developers.stellar.org/docs/build/agentic-payments/mpp): one-off charges and streaming sessions over payment channels.
- [Stellar CLI for Agents](https://developers.stellar.org/docs/tools/cli/agent-cli): token commands, skills and safety guidance for agents that hold and move money.
- [Pay for APIs with x402 from the CLI](https://developers.stellar.org/docs/tools/cli/agent-cli/guides/pay-for-apis-x402)
- [CLI plugins list](https://developers.stellar.org/docs/tools/cli/plugins-list)

## Stablecoins and Cross-Chain

- [USDT0 on Stellar](https://developers.stellar.org/launch/usdt0)
- [Transfers with USDT0 through LayerZero](https://developers.stellar.org/docs/tokens/usdt0-layerzero): mainnet only.
- [Circle CCTP](https://developers.stellar.org/docs/tokens/cross-chain-transfers): USDC across chains.
  - [Stellar CCTP contract addresses](https://developers.circle.com/cctp/references/stellar-contracts)
  - CCTP works on testnet.
- [LayerZero on Stellar](https://docs.layerzero.network/v2/developers/stellar/overview): cross-chain messages and tokens; testnet endpoint available.
- [Axelar on Stellar](https://docs.axelar.dev/dev/send-tokens/stellar/intro)
- [Asset issuance stack](https://developers.stellar.org/docs/tokens/asset-issuance-stack): regulated tokens, vaults and compliance modules.

Some assets are allowlisted or have clawback enabled. Check an asset's flags before you build around it, and always verify the issuer as well as the asset code.

## Oracles

- [Oracle providers on Stellar](https://developers.stellar.org/docs/data/oracles/oracle-providers): Reflector, RedStone, Chainlink and Pyth, with mainnet and testnet contract addresses.

Never trust a single price feed for anything that moves money. Check freshness and the liquidity behind it.

## Privacy and ZK

- [ZK on Stellar](https://developers.stellar.org/docs/build/apps/zk)
- [Privacy on Stellar](https://developers.stellar.org/docs/build/apps/privacy)
- [Confidential Tokens (OpenZeppelin)](https://docs.openzeppelin.com/stellar-contracts/tokens/confidential/confidential)
- [Stellar Private Payments developer preview](https://stellar.org/blog/developers/developer-preview-stellar-private-payments)
- [RISC Zero verifier tutorial](https://stellar.org/blog/developers/risc-zero-verifier)
- [Noir / UltraHonk verifier](https://github.com/NethermindEth/rs-soroban-ultrahonk)
- [Groth16 verifier example](https://github.com/stellar/soroban-examples/tree/main/groth16_verifier)

Most privacy applications are testnet previews. The Noir verifier proves that a statement holds but does not hide inputs yet; for hidden inputs today, use a Groth16 stack. If you are reusing a ZK contract built with Soroban SDK 25.0.0 to 25.2.x, rebuild it on a current SDK first.

## DeFi to Plug Into

- [Blend (lending)](https://docs.blend.capital/mainnet-deployments)
- [Soroswap (swaps and aggregation)](https://soroswap.finance)
- [DeFindex (yield vaults)](https://defindex.io)
- [Aquarius (AMM)](https://aqua.network)
- [Curve on Stellar](https://news.curve.finance/curve-is-live-on-stellar)
- [AXIS (order book)](https://axis.markets/docs/developers/overview/)
- [Zenex (perpetuals)](https://zenex-docs.pages.dev/deployments/contract-addresses)
- [Templar Precept (institutional lending markets)](https://www.templarfi.org/blog/precept)
- [XOXNO (lending and swap aggregator)](https://xoxno.com/docs/stellar-lending/overview): Hub-and-spoke lending with shared liquidity and Position NFTs, plus a swap aggregator that routes across Stellar DEXs including Curve.
- [DeFi security standards and best practices](https://stellar.org/blog/ecosystem/stellar-defi-security-standards-and-best-practices)

## Developer Tooling

- [Stellar CLI](https://developers.stellar.org/docs/tools/cli)
- [Scaffold Stellar](https://developers.stellar.org/docs/tools/scaffold-stellar): contracts, frontend and typed clients in one project.
- [OpenZeppelin Contracts for Stellar](https://developers.stellar.org/docs/tools/openzeppelin-contracts)
- [Stellar Registry](https://developers.stellar.org/meetings/2026/11/12): introduced at the November 12 developer meeting. On-chain names and versions for contracts.
- [RPC queryEvents (beta)](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/queryEvents)
- [RPC providers](https://developers.stellar.org/docs/data/apis/rpc/providers)
- [Fuzzing and property testing](https://developers.stellar.org/docs/build/guides/testing/fuzzing)

## AI Development Assistance

- [Stellar Raven MCP](https://raven.stellar.org): SDF's MCP server for AI agents. Connect your agent once at <https://raven.stellar.org/mcp> and it gets Stellar docs plus live ecosystem data in one place.
  - [Raven playground](https://raven.stellar.org/playground)
  - [Raven source](https://github.com/stellar-experimental/stellar-raven)
- [Building with AI](https://developers.stellar.org/docs/build/building-with-ai): how to connect Raven, the Stellar Docs MCP server and Stellar Skills to your agent.
- [Stellar Skills](https://skills.stellar.org/): agent-readable guides for contracts, payments, ZK, cross-chain and more.
- [Stellar Dev Skill repository](https://github.com/stellar/stellar-dev-skill)
- [llms.txt](https://developers.stellar.org/llms.txt)

## Wallets

- [Stellar Wallets Kit](https://stellarwalletskit.dev): one library to connect all the major Stellar wallets, in React, Vue, Angular or plain JavaScript.
  - [Stellar Wallets Kit repository](https://github.com/Creit-Tech/Stellar-Wallets-Kit)
- [Varial (formerly Freighter)](https://stellar.org/blog/foundation-news/freighter-is-now-varial)
- [Six ways to connect a wallet](https://developers.stellar.org/meetings/2026/08/202026): developer meeting from August 20.

## 2026 in Numbers

- [Q1 report: Execution at Network Scale](https://stellar.org/blog/foundation-news/q1-2026-execution-at-network-scale)
- [Q2 report: What Stellar Was Built for Has Arrived](https://stellar.org/blog/foundation-news/q2-2026-what-stellar-was-built-for-has-arrived)
- [Q3 report: The Rail Put to Work](https://stellar.org/blog/foundation-news/q3-2026-the-rail-put-to-work)

## Core Stellar Dev Tools

- [Stellar Docs](https://developers.stellar.org/)
- [Stellar Lab](https://lab.stellar.org): inspect transactions, fund testnet accounts and explore contracts.
- [SDKs](https://developers.stellar.org/docs/tools/sdks)

## Community Resources

- [Stellar Developer Telegram Group](https://t.me/+xbR70co9lYU1YmQx)
- [Stellar Dev Discord](https://discord.gg/stellardev)
- [Stellar Ecosystem Resources](https://github.com/stellar/ecosystem-resources/)
- [Stellar Ecosystem DB](https://github.com/lumenloop/stellar-ecosystem-db): find existing work before building from scratch.
