# Stellar CRE resolution rehearsal

This HTTP-triggered resolution workflow runs on Stellar testnet. Run it only for a labelled dummy. It never reads an outside price feed for the INDEX. The [oracle and venue guide](../../contracts/eros-oracle/README.md) describes ST-06 and ST-11.

**The testnet mock forwarder performs no Chainlink signature check.** Anyone can transmit to it. The independent simulation signers authorize a specific report and can control the simulated proposal. No production forwarder, registered workflow, live AI panel or real market is configured.

## Local verification

Use Bun, Node 22.12+ with WASI, the locked Stellar SDK and the Stellar alpha of the CRE SDK. The separate test of the independent signer also uses the workspace's installed `stellar/clients` dependencies. From this directory run the following commands.

```sh
mkdir -p ../../target/codex/cre
bun install --frozen-lockfile --ignore-scripts
./node_modules/.bin/cre-setup
bun test
bun run typecheck
bun run build
bun run smoke
```

The SDK tests use synthetic registry, feed and receiver responses. The last command runs the **compiled Javy Wasm** in a local Node WASI host. It supplies a pending synthetic request, one simulated observation, a local v1 header and a simulated delivery. It checks the exact bytes passed to the Stellar capability. The host has no network or secret capability. It uses public test seeds. The Javy entry point never imports the test signer or host.

`bun run replay` separately makes read-only RPC simulations against the public dummy in `config.dummy.json`. It checks the testnet passphrase, mock version, market label, ID and spec hash, then feeds the resolution response into the Wasm host. It expects the sample request to be inactive and permits only that single read. This check depends on the lifetime and state of that particular testnet fixture.

To verify byte compatibility, run the Rust CRE tests with `CRE_WORKFLOW_CHECK=1` and the Wasm paths in the [integration instructions](../../contracts/eros-oracle/README.md#reproduce-the-upstream-checks). Bun independently signs the report for the host's dummy oracle. The test compares all 64 bytes of metadata and the entire XDR payload, then invokes the downloaded testnet mock inside the Soroban host.

## CRE CLI dry run

Use [CRE CLI v1.43.0](https://github.com/smartcontractkit/cre-cli/releases/tag/v1.43.0) and `@chainlink/cre-sdk@1.17.1-alpha.stellar.1`. The CLI needs working credentials. From `stellar/workflows/`, with that CLI on PATH, the dry-run command is

```sh
cre workflow simulate ./resolution --target local-sim --non-interactive --trigger-index 0 --http-payload ./resolution/request.dummy.json --wasm ../target/codex/cre/workflow.wasm
```

Keep broadcasting disabled. The public dummy points at a previous oracle revision and has no simulation signatures. It is for a read/skip rehearsal only. A full rehearsal requires an isolated instance of the revision in this tree with matching bindings. The local host exercises the report encoder and reply shape independently of the CLI. It cannot validate the CLI's Stellar report encoder, generated metadata, authentication, consensus or transaction delivery.

## Request and report

1. Use the market ID, spec hash, request count and decimal seconds from the pending request. The handler reads the registry from the configured testnet contract, requires a DUMMY label and rechecks the state, time, trust set, feed hash, host and forwarder. The feed evaluator is copied from `oracle/src/feedspec`. It preserves integer and decimal lexemes. Secret references are confined to configured hosts. The provided fixture has none.
2. The handler requests identical results across nodes. A non-final observation, fetch error or disagreement produces no report. With no signatures, a final result returns `digest:marketId:YES-or-NO:valueHash:digest`. The observation time is the pinned request time in seconds.
3. Supply signatures from the allowed test signers in ascending public-key order. Each item has a 32-byte `signer` and a 64-byte `signature`, both 0x-prefixed hex. No private keys go in the request. The handler reads and evaluates again. Any change to the signed fields invalidates the signatures.
4. The first non-revoked workflow ID in the pinned set and the [local suffix](metadata.ts) must match the generated metadata exactly. The suffix is ten name bytes, twenty owner bytes and two report ID bytes. These are synthetic local fixture values. A different header is rejected before delivery. The handler requires success from both the transaction and the receiver. Even a successful proposal must pass the existing bonded assertion path.
