import Link from "next/link";
import { chainCopy, EXPLORER_URL, explorerAddress } from "@/config/chain";
import { markets, publicManifest } from "@/config/deployment";
import { Note, Table, type DocGroup } from "./kit";

const CONTRACT_ROLES: Record<string, string> = {
  vault: "Holds every trader's collateral and each market's reserve, and records market state. Deposits and withdrawals",
  engine: "Market listing, activation, halting and settlement",
  trade: "Placing, matching and cancelling orders",
  account: "Moving collateral in and out of a market, claims, and reserve shares",
  keeper: "Hourly updates, liquidation and settlement preparation",
  lens: "Read-only views used by this app. Holds no funds and can be replaced",
  oracle: "Runs each market's resolution",
  venue: "Posts proposed outcomes to Tholos and reads the result",
  native: "Issues YES and NO tokens against USDC",
};

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const Addr = ({ a }: { a: string }) => <a href={explorerAddress(a)} target="_blank" rel="noreferrer" title={a} className="tnum">{short(a)} ↗</a>;

export const reference: DocGroup = {
  title: "Reference",
  pages: [
    {
      slug: "units",
      title: "Units",
      summary: "Protocol units, integer arithmetic and numeric limits.",
      sections: [
        { id: "units", title: "Units", body: <Table rows={[
          ["Unit", "Size", "Used for"],
          ["Claim", "Pays 1 USDC on YES, 0 on NO", "Position sizes"],
          ["Lot", "0.001 claim", "Minimum order and position increment"],
          ["Tick", "0.001 of price, from 1 (0.001) to 999 (0.999)", "Prices"],
          ["Atom", "0.000001 USDC (6 decimals)", "Balances inside Eros. Stellar USDC has 7 decimals; the extra digit is not used"],
          ["Q", "One atom × 10¹⁸", "Internal cash inside a market"],
        ]} /> },
        { id: "maths", title: "Arithmetic", body: <>
          <p>All amounts are integers; no floating-point arithmetic is used. A fill of L lots at tick t moves exactly L × t atoms of cash between the two sides, and one lot pays exactly 1,000 atoms (0.001 USDC) if YES wins.</p>
          <p>Internal cash is tracked in Q, 10¹⁸ times finer than an atom, to preserve precision in funding and premium. Fractional remainders are never rounded up into withdrawable collateral, and all risk calculations round against the trader.</p>
        </> },
        { id: "limits", title: "Limits", body: <ul>
          <li>Prices: 0.001 to 0.999, in steps of 0.001.</li>
          <li>Position size: up to 2⁴⁰ lots.</li>
          <li>Order book: 999 price levels with first-in-first-out priority and a bounded number of fills per order.</li>
          <li>Each market has a maximum number of participating accounts.</li>
        </ul> },
        { id: "formatting", title: "Display conventions", body: <ul>
          <li>Values are read from one ledger at a time; values displayed together share a ledger.</li>
          <li>Numbers use tabular figures.</li>
          <li>Unavailable values are shown with a reason, never as zero.</li>
          <li>YES and NO token prices are displayed in cents (56.3¢ = 0.563).</li>
        </ul> },
      ],
    },
    {
      slug: "contracts",
      title: "Contracts and addresses",
      summary: `Deployed contracts on ${chainCopy.network}, read from the deployment record.`,
      sections: [
        { id: "network", title: "Network", body: <Table rows={[
          ["", ""],
          ["Network", chainCopy.network],
          ["Passphrase", publicManifest.passphrase],
          ["Collateral", <Addr key="c" a={publicManifest.collateral.address} />],
          ["AXIS exchange", <Addr key="a" a={publicManifest.axis} />],
          ["Explorer", <a key="x" href={EXPLORER_URL} target="_blank" rel="noreferrer">{chainCopy.explorerHost} ↗</a>],
        ]} /> },
        { id: "core", title: "Contracts", body: <Table rows={[
          ["Contract", "Address", "Code hash", "What it does"],
          ...Object.entries(publicManifest.contracts).map(([name, c]) => [name, <Addr key={name} a={c.address} />, <span key={`${name}-h`} className="tnum" title={c.wasm}>{c.wasm.slice(0, 12)}…</span>, CONTRACT_ROLES[name]]),
        ]} /> },
        { id: "markets", title: "Markets", body: <>
          <p>All markets share the contracts above. Each one is identified by a 32-byte id and has its own order book, accounts and reserve.</p>
          <Table rows={[
            ["Market", "Market id", "YES token", "NO token", ""],
            ...markets.map((m) => [m.title, <span key="id" className="tnum" title={m.engine}>{short(m.engine)}</span>, <Addr key="y" a={m.stellar.yes} />, <Addr key="n" a={m.stellar.no} />, <Link key="o" href={`/m/${m.engine}`}>Open ↗</Link>]),
          ]} />
        </> },
        { id: "verify", title: "Verification", body: <Note>
          <p>Before trading, the app checks that it is connected to Stellar testnet and that each contract runs the code hash listed here. It does not build transactions for markets outside this list.</p>
          <p>Compare the contract address in the wallet confirmation with the addresses on this page.</p>
        </Note> },
      ],
    },
    {
      slug: "glossary",
      title: "Glossary",
      summary: "Definitions of terms used throughout the protocol and interface.",
      sections: [
        { id: "terms", title: "Terms", body: <Table rows={[
          ["Term", "Meaning"],
          ["Allocate", "Assignment of free vault collateral to a market"],
          ["Bootstrap", "Initial pricing mode without a mark; only fully backed orders within the index band"],
          ["Claim", "Unit of exposure; pays 1 USDC on YES and 0 on NO"],
          ["Claims ready", "Settlement phase in which payouts are claimable"],
          ["Deficit", "Negative account value under an outcome; covered by the reserve"],
          ["Equity", "Cash plus the position valued at the mark"],
          ["Epoch", "One-hour accounting period for funding and premium"],
          ["Fully backed", "Account value is non-negative under both YES and NO"],
          ["Funding", "Periodic payment between longs and shorts that aligns the mark with the index"],
          ["Grace", "One-hour period to restore an account below initial margin"],
          ["Halt", "End of trading, at T or on an early halt"],
          ["Index", "300-second TWAP of the YES price on AXIS"],
          ["Initial margin (IM)", "Equity required to increase exposure or release collateral"],
          ["INVALID", "Outcome for questions that cannot be resolved as YES or NO; settles at a captured price"],
          ["IOC", "Immediate or cancel; unfilled quantity is cancelled"],
          ["Keeper", "Any account performing permissionless upkeep: rollovers, sampling, liquidation and settlement"],
          ["Ledger", "One batch of Stellar transactions, closed about every five seconds"],
          ["Lot", "0.001 claim; the minimum size increment"],
          ["Maintenance margin (MM)", "Minimum equity to hold a position; below it the account is eligible for liquidation"],
          ["Mark", "Price used for margin, health and P&L"],
          ["Open interest", "Total long claims outstanding, equal to total short claims"],
          ["Post only", "Order that rests without matching; rejected if it would match on entry"],
          ["Premium", "Payment from leveraged accounts to the reserve for deficit coverage"],
          ["Reduce only", "Order flag or market state permitting only position reductions"],
          ["Release", "Return of market collateral to the free vault"],
          ["Reserve", "Per-market capital pool that absorbs leveraged losses"],
          ["T", "Scheduled resolution time of a market"],
          ["Takeover", "Transfer of an entire account to the reserve; the account's claim becomes zero"],
          ["Tick", "Price increment of 0.001"],
          ["USDC", "Circle's test USDC on Stellar testnet, used as collateral"],
        ]} /> },
      ],
    },
    {
      slug: "faq",
      title: "Troubleshooting",
      summary: "Common questions and issues, and how to resolve them.",
      sections: [
        { id: "max-loss", title: "Maximum loss", body: <p>The maximum loss in a market is the collateral allocated to it. Losses beyond that amount are absorbed by the reserve; an account can never owe a debt.</p> },
        { id: "collateral-value", title: "Collateral value", body: <p>The current deployment runs on {chainCopy.network} and uses test USDC, which has no monetary value. See <Link href="/terms">Terms of use</Link>.</p> },
        { id: "no-price", title: "Mark or index unavailable", body: <p>The market is most likely new or resuming after an interruption. The index needs about seven minutes of prices, and the mark a further minute of book samples. See <Link href="/docs/terminal#waking">When trading opens</Link>.</p> },
        { id: "leverage-low", title: "Leverage below 5×", body: <p>5× is a ceiling. Available leverage decreases with time to resolution, position size and reserve capacity, and is 1× during bootstrap and from T − 12h 30m. See <Link href="/docs/leverage#caps">Leverage caps</Link>.</p> },
        { id: "rejected", title: "Order rejected", body: <p>The ticket displays the contract&apos;s reason. Common causes are insufficient margin (including open orders), an epoch rollover in progress and reduce-only mode. See <Link href="/docs/orders#rejections">Rejection reasons</Link>.</p> },
        { id: "not-filled", title: "Transaction confirmed without a fill", body: <p>A confirmed transaction indicates submission, not execution. Limit orders may be resting in Open orders; IOC orders may have found no liquidity at the limit price.</p> },
        { id: "release", title: "Collateral release unavailable", body: <p>Release requires a fresh index, including for flat accounts, and is paused during epoch rollover. Leveraged accounts may release only collateral in excess of initial margin. Free vault balance can always be withdrawn.</p> },
        { id: "funding-stuck", title: "Incomplete funding sequence", body: <p>Each funding step is a separate transaction, and confirmed steps are listed with explorer links. Collateral that was deposited but not allocated remains in the free vault and is used first on retry.</p> },
        { id: "xlm", title: "Not enough XLM", body: <p>Every transaction pays a fee in XLM. Select <strong>Get test XLM</strong> in the wallet menu.</p> },
        { id: "expired", title: "Transaction expired", body: <p>A transaction must be signed and sent within about three minutes. If the wallet prompt stays open longer, it expires, never runs and costs nothing. Submit the action again.</p> },
        { id: "history", title: "History unavailable", body: <p>History is served by an indexer. When the indexer is unavailable, history and history-based P&L are reported as unavailable; current balances and positions continue to be read from the chain.</p> },
        { id: "wrong-wallet", title: "Balances not shown", body: <p>Confirm the selected wallet in the wallet menu. Balances and positions are scoped per address, and switching wallets does not transfer funds.</p> },
        { id: "claimed-final", title: "Outcome final but claims unavailable", body: <p>Claims open after settlement preparation completes, which follows oracle finality. Preparation can be advanced by any user from the Operations panel.</p> },
        { id: "support", title: "Support", body: <p>Contact the Eros Markets team through the channel through which testnet access was provided. Never share a private key or seed phrase.</p> },
      ],
    },
  ],
};
