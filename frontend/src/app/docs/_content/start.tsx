import Link from "next/link";
import { Cards, Note, Table, type DocGroup } from "./kit";
import { chainCopy } from "@/config/chain";

export const introduction: DocGroup = {
  title: "Introduction",
  pages: [
    {
      slug: "",
      title: "Overview",
      summary: "Eros Markets lets you go long or short on real-world event outcomes, with leverage, on an on-chain order book on Stellar.",
      sections: [
        { id: "introduction", title: "Introduction", body: <>
          <p>Each Eros market is a binary question with a scheduled resolution time, for example &ldquo;Will the Golden State Warriors beat the Miami Heat on 5 November 2026?&rdquo; The YES price trades between 0 and 1 and represents the market&apos;s implied probability of the event.</p>
          <p>Traders take a <strong>long</strong> position to gain from a rising YES price or a <strong>short</strong> position to gain from a falling one. A position can be closed at any time before the market halts, or held to resolution and settled against the actual outcome. Eligible markets support leverage of up to 5×.</p>
          <p>Order matching, margin checks, the reserve that backs leverage, and settlement are all executed by contracts on Stellar.</p>
        </> },
        { id: "design", title: "Design principles", body: <>
          <p>A YES claim pays 1 if the event occurs and 0 if it does not. At resolution, its price does not converge gradually: it moves to 0 or 1 in a single ledger. A leveraged position on the losing side cannot be liquidated in time, so its loss cannot be recovered from the trader. Eros addresses this with two rules:</p>
          <ol>
            <li><strong>Leverage is unwound before resolution.</strong> From T − 12h 30m, every account must return to full backing on a fixed schedule.</li>
            <li><strong>Residual losses are covered by a pre-funded reserve.</strong> The contracts continuously verify that the reserve can meet all deficits under both a YES and a NO outcome.</li>
          </ol>
          <p>As a result, a trader&apos;s maximum loss in a market is limited to the collateral allocated to it. Losses beyond that amount are absorbed by the reserve.</p>
        </> },
        { id: "market-types", title: "Market types", body: <>
          <Table rows={[
            ["", "Event perpetual", "YES and NO tokens"],
            ["What you hold", "A long or short position on the YES price", "YES or NO tokens in your own wallet"],
            ["Leverage", "Up to the market's cap (maximum 5×)", "None"],
            ["Where it trades", "The Eros on-chain order book", "AXIS, an order-book exchange on Stellar"],
            ["Price reference", "The YES price on AXIS and the Eros book", "AXIS prices"],
            ["Settlement", "Claim from the market", "Redeem winning tokens for USDC"],
          ]} />
          <p>Every market has both. Switch between them at the top of the market page: <strong>Perp on Eros (long / short)</strong> or <strong>YES/NO tokens on AXIS (spot)</strong>.</p>
        </> },
        { id: "architecture", title: "Architecture", body: <Table rows={[
          ["Component", "Responsibility"],
          ["Vault", "Holds trader collateral and each market's reserve, and records every market's state"],
          ["Engine, trade, account and keeper contracts", "Order matching, margin, liquidation and settlement for every market. Only these can change what the vault records"],
          ["Lens", "Read-only views, including the order preview"],
          ["Oracle", "Decides outcomes. The only contract that can halt or settle a market early"],
          ["Venue", "Posts each proposed outcome to Tholos, where it can be disputed"],
          ["Native", "Issues YES and NO tokens against USDC"],
          ["Price publisher", "Reads the YES price on AXIS and publishes it on chain as the index"],
          ["Keepers", "Anyone can run them: hourly updates, price samples, liquidations and settlement"],
        ]} /> },
        { id: "testnet", title: "Network status", body: <>
          <p>Eros runs on Stellar testnet. In the current deployment:</p>
          <ul>
            <li>Collateral is Circle&apos;s test <strong>USDC</strong>. It has no monetary value.</li>
            <li>Risk parameters use a synthetic calibration.</li>
            <li>Resolution layer 1 uses Chainlink&apos;s mock forwarder for testnet, which delivers reports without checking a Chainlink network&apos;s signatures. Eros test signers sign each report instead.</li>
            <li>Disputes are decided by three test resolvers run by Eros, not by an independent group.</li>
            <li>Testnet is reset from time to time, which removes every market.</li>
          </ul>
        </> },
        { id: "next-steps", title: "Next steps", body: <Cards items={[
          { href: "/docs/quick-start", title: "Quick start", text: "Connect a wallet, obtain test collateral and place a first order." },
          { href: "/docs/event-perps", title: "Event perpetuals", text: "Claims, pricing, and long and short exposure." },
          { href: "/docs/leverage", title: "Leverage and margin", text: "Leverage limits, margin requirements and admission checks." },
          { href: "/docs/lifecycle", title: "Market lifecycle", text: "The schedule each market follows through to settlement." },
          { href: "/docs/resolution", title: "Resolution", text: "How outcomes are proposed, disputed and finalized." },
          { href: "/docs/glossary", title: "Glossary", text: "Definitions of the terms used across the protocol." },
        ]} /> },
      ],
    },
    {
      slug: "event-perps",
      title: "Event perpetuals",
      summary: "The instrument traded on Eros: claims, prices, position direction and settlement.",
      sections: [
        { id: "claims", title: "Claims", body: <>
          <p>All exposure on Eros is denominated in <strong>claims</strong>. A claim pays <strong>1 USDC on YES</strong> and <strong>0 on NO</strong>. If a market resolves INVALID, a claim pays a captured price between 0 and 1 (see <Link href="/docs/settlement">Settlement and claims</Link>).</p>
          <p>Because a claim pays at most 1, its price is bounded between 0 and 1 and can be read as an implied probability. Prices are quoted in increments of 0.001, from 0.001 to 0.999.</p>
        </> },
        { id: "direction", title: "Position direction", body: <>
          <p>A <strong>long</strong> position gains when the YES price rises and pays out if the event occurs. A <strong>short</strong> position gains when the YES price falls and pays out if it does not. Because the NO price is always 1 minus the YES price, NO exposure maps directly to YES exposure:</p>
          <Table rows={[
            ["Position", "Equivalent to", "Profits when"],
            ["Long YES", "Short NO", "The YES price rises, or the event occurs"],
            ["Short YES", "Long NO", "The YES price falls, or the event does not occur"],
          ]} />
          <p>Each account holds a single net position per market. A sell order against a long position reduces that position; it does not open a separate short.</p>
        </> },
        { id: "example", title: "Example", body: <>
          <p>The YES price is 0.40. A trader opens a fully backed long of 100 claims at a cost of 100 × 0.40 = <strong>40 USDC</strong>.</p>
          <Table rows={[
            ["Scenario", "Result"],
            ["Price rises to 0.55; position closed", "55 USDC returned, a profit of 15 USDC"],
            ["Held to resolution; outcome YES", "100 USDC paid (1 per claim)"],
            ["Held to resolution; outcome NO", "0 paid; the 40 USDC cost is lost"],
          ]} />
          <p>A fully backed short of 100 claims at 0.40 requires 100 × (1 − 0.40) = 60 USDC, which is its maximum loss if the event occurs.</p>
        </> },
        { id: "perpetual", title: "Perpetual mechanics", body: <>
          <p>A conventional perpetual future tracks an underlying price indefinitely, with periodic funding keeping it aligned with spot. Eros applies the same structure to events: the Eros book trades against an external reference price, the <strong>index</strong>, and on leveraged markets an hourly <Link href="/docs/funding">funding</Link> payment keeps the two aligned.</p>
          <p>Unlike a conventional perpetual, an event perpetual has a scheduled end. It trades as a perpetual while the question is open, then unwinds leverage and settles on the observed outcome.</p>
        </> },
        { id: "time-decay", title: "Time to resolution", body: <>
          <p>The expected total movement of an event price is independent of the time remaining. With one month remaining, that movement is distributed across a month; with one hour remaining, it is concentrated into an hour, and at resolution it occurs as a single jump.</p>
          <p>For this reason, margin requirements increase as resolution approaches, available leverage can decrease without any change in price, and all leveraged accounts must be fully backed before the final twelve hours. See <Link href="/docs/leverage">Leverage and margin</Link> and <Link href="/docs/lifecycle">Market lifecycle</Link>.</p>
        </> },
      ],
    },
  ],
};

export const gettingStarted: DocGroup = {
  title: "Getting started",
  pages: [
    {
      slug: "quick-start",
      title: "Quick start",
      summary: "Connect a wallet, fund a market and place a first order.",
      sections: [
        { id: "guided", title: "Guided setup", body: <p>The <Link href="/start">Start</Link> page walks through the steps below and marks each one complete as it detects the result on chain. The steps can also be performed manually, as described here.</p> },
        { id: "prerequisites", title: "Prerequisites", body: <ul>
          <li>A device with a passkey (Face ID, fingerprint or PIN), a Stellar wallet such as Varial, xBull, Albedo or LOBSTR, or the built-in test wallet.</li>
          <li>Test XLM for transaction fees. The Start page and the wallet menu request it for you. Passkey accounts do not need any.</li>
        </ul> },
        { id: "log-in", title: "1. Connect a wallet", body: <>
          <p>Select <strong>Connect wallet</strong> in the header and choose one:</p>
          <ul>
            <li><strong>Passkey.</strong> Nothing to install and no seed phrase. Your face, fingerprint or device PIN creates a Stellar testnet account. For each transaction the app shows what it does, and after you confirm, your device asks for the passkey.</li>
            <li><strong>Test wallet.</strong> Nothing to install. It creates a free testnet account in this browser. The app shows each transaction and signs it only after you confirm.</li>
            <li><strong>Existing wallet.</strong> Pick it from the list and approve the connection request. Every transaction is confirmed in the wallet.</li>
          </ul>
          <p>Market data is available without a wallet. You only need one to sign transactions.</p>
        </> },
        { id: "get-xlm", title: "2. Get test XLM", body: <>
          <p>Every transaction pays a small fee in XLM. Select <strong>Get test XLM</strong> on the Start page or in the wallet menu. A new address receives 10,000 test XLM, which also creates its account.</p>
          <Note>Real XLM cannot pay testnet fees, and test XLM has no value.</Note>
        </> },
        { id: "get-tusdc", title: "3. Get test USDC", body: <p>Select <strong>Get 1,000 USDC</strong> on the Start page or in the wallet menu. This swaps some of your free test XLM for Circle&apos;s test USDC on Stellar&apos;s built-in test exchange, and adds USDC to your account in the same transaction.</p> },
        { id: "trade", title: "4. Place an order", body: <>
          <p>Open a market from <Link href="/markets">Markets</Link>. In the order ticket, select <strong>Long YES</strong> or <strong>Short YES</strong>, enter a size in claims and choose a leverage. For a new position, the ticket calculates the collateral the order requires and adds the funding transactions (deposit and allocate) ahead of the order. Each step is a separate transaction, because Stellar runs one contract call per transaction. Every step is listed, and the funding amount must be acknowledged, before anything is signed.</p>
          <p>Review the contract preview, which reports whether the order is admissible, its cost and its effect on the position, then submit. Filled quantity appears in the <strong>Position</strong> tab; resting quantity appears in <strong>Open orders</strong>.</p>
          <Note>A confirmed transaction does not imply a filled order. Orders can fill partially, rest on the book or be rejected. Confirm the result in the Position and Open orders tabs.</Note>
        </> },
        { id: "monitor", title: "5. Monitor the position", body: <p>The Position tab shows the account&apos;s current value, profit or loss since funding, leverage and remaining margin before liquidation. <Link href="/portfolio">Portfolio</Link> aggregates these figures across markets. See <Link href="/docs/positions">Positions and P&L</Link>.</p> },
        { id: "next-steps", title: "Next steps", body: <Cards items={[
          { href: "/docs/orders", title: "Placing orders", text: "Order types, reduce-only, Max and leverage sizing." },
          { href: "/docs/positions", title: "Positions and P&L", text: "Position fields, closing and P&L calculation." },
          { href: "/docs/faq", title: "Troubleshooting", text: "Common issues and their resolution." },
        ]} /> },
      ],
    },
    {
      slug: "wallets",
      title: "Wallets",
      summary: "Passkeys, supported wallets, the test wallet, and how transactions are signed.",
      sections: [
        { id: "wallet-types", title: "Wallet types", body: <>
          <p>Wallets connect through <a href="https://stellarwalletskit.dev" target="_blank" rel="noreferrer">Stellar Wallets Kit</a>.</p>
          <Table rows={[
            ["Type", "Where the key is", "Notes"],
            ["Your own wallet", "In the wallet", "Every transaction is confirmed in the wallet"],
            ["Passkey", "In your device or password manager", "Test network only; every transaction is confirmed in a popup, then with your face, fingerprint or PIN"],
            ["Test wallet", "Unencrypted in this browser", "Test network only; every transaction is confirmed in a popup; for trying the app"],
          ]} />
        </> },
        { id: "passkeys", title: "Passkey accounts", body: <>
          <p>A passkey account is a smart contract on Stellar that obeys one passkey. Its code is <a href="https://github.com/OpenZeppelin/stellar-contracts" target="_blank" rel="noreferrer">OpenZeppelin&apos;s smart account</a>, and the app talks to it through <a href="https://github.com/stellar/smart-account-kit" target="_blank" rel="noreferrer">smart-account-kit</a>. The passkey signs one action at a time, and each signature expires within minutes.</p>
          <p>A contract cannot send its own transactions. A throwaway testnet account in this browser sends them and pays the fees. It has no rights over the passkey account, so it cannot move your funds. If it is lost, the app makes another.</p>
          <p>If your passkey syncs to another device, choose <strong>Use a passkey I already have</strong> there. A passkey only works at the web address where it was created.</p>
          <Note tone="warn">The passkey is the only key to the account. If you delete it, nobody can recover the account. The account software and its client have not had a full public audit, and Eros uses them on the test network only.</Note>
        </> },
        { id: "multiple", title: "Changing wallets", body: <>
          <p>Choose <strong>Use another wallet</strong> in the wallet menu. Balances, positions and orders belong to the connected address, so changing wallets does not move funds or positions.</p>
          <Note tone="warn">Changing the wallet during a multi-step sequence cancels the remaining steps. A transaction that was already submitted can still execute; check balances and the explorer before retrying.</Note>
        </> },
        { id: "network", title: "Network", body: <p>Eros runs on {chainCopy.network} only. Each signed transaction is checked before it is sent: it must be the one you reviewed, signed by the connected account for the test network. Anything else is discarded.</p> },
        { id: "export", title: "Keeping a test wallet", body: <p>Use <strong>Show secret key</strong> in the wallet menu to import the test wallet into another wallet. Clearing browser storage deletes it.</p> },
        { id: "storage", title: "Browser storage", body: <p>Connecting a wallet needs browser storage. If storage is blocked, public pages remain available and the wallet button explains how to restore the connection.</p> },
      ],
    },
  ],
};
