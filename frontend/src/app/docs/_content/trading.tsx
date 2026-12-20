import Link from "next/link";
import { Note, Table, type DocGroup } from "./kit";

export const trading: DocGroup = {
  title: "Trading",
  pages: [
    {
      slug: "terminal",
      title: "Trading terminal",
      summary: "Layout and components of the market page.",
      sections: [
        { id: "layout", title: "Layout", body: <p>Each market has a dedicated terminal. On desktop, the order ticket and Balances panel occupy the left column, the order book the centre and the price chart the right, with account activity below. On smaller screens the panels stack vertically.</p> },
        { id: "header", title: "Market header", body: <>
          <p>The header displays the market question, status, YES <strong>mark</strong> and <strong>index</strong> prices, open interest, currently available leverage and the trading close time.</p>
          <p>Values that the contract cannot yet supply are rendered as an outlined marker with a reason (for example &ldquo;no mark&rdquo; or &ldquo;book empty&rdquo;). Unavailable values are never displayed as zero.</p>
        </> },
        { id: "chart", title: "Price chart", body: <>
          <p>The chart plots the recorded index. The range selector supports <strong>Live, 1H, 6H, 1D</strong> and <strong>All</strong>; individual points can be inspected by pointer or arrow keys.</p>
          <ul>
            <li>The solid series is the YES price published from AXIS. The trading <strong>index</strong> is its 300-second time-weighted average.</li>
            <li>The optional dashed line is the <strong>current</strong> mark, not a historical mark series.</li>
            <li>Invalid observations and gaps longer than 30 seconds break the series.</li>
          </ul>
          <p>The chart and order book share a single price axis from 0.00 to 1.00.</p>
        </> },
        { id: "book", title: "Order book", body: <>
          <p>Bids are shown in green and asks in orange. Sizes are the claims resting at each price that have not expired or been cancelled. A resting order can still be refused when it is matched, if its owner no longer has enough margin, so the order preview and the fill decide the size you get.</p>
          <p>Selecting a price level copies it into the order ticket without submitting anything.</p>
        </> },
        { id: "tabs", title: "Account tabs", body: <>
          <Table rows={[
            ["Tab", "Contents"],
            ["Position", "Account value, P&L, position details, and Close / Reduce 50% actions"],
            ["Open orders", "Resting orders, with cancel and cancel-all"],
            ["History", "Fills, deposits, releases and claims (requires the indexer)"],
          ]} />
          <p>The <strong>Market details</strong> selector provides additional panels: Market info (rules and contract details), Risk, Liquidity (the reserve), Resolution and Operations (permissionless upkeep).</p>
        </> },
        { id: "waking", title: "When trading opens", body: <>
          <p>A new market needs a short price history before it accepts trades that take liquidity:</p>
          <Table rows={[
            ["Stage", "Condition", "Typical duration"],
            ["Price", "Published prices fill the 300-second index window", "About seven minutes"],
            ["Trading", "The mark has one minute of order-book samples", "About one minute"],
            ["Full leverage", "Pricing switches to normal at the start of an hour", "Up to one hour"],
          ]} />
          <p>The same applies after an interruption in prices. Until the index is available, the ticket says so and orders are refused.</p>
        </> },
        { id: "block", title: "Ledger consistency", body: <p>Stellar closes a ledger about every five seconds. A market&apos;s values are read together from one ledger. The connection indicator in the header reports whether the connection is live, lagging or unreachable. If the terminal reports an interrupted connection, refresh before trading.</p> },
      ],
    },
    {
      slug: "orders",
      title: "Placing orders",
      summary: "Order direction, order types, previews, sizing and admission.",
      sections: [
        { id: "direction", title: "Direction", body: <p>The ticket offers <strong>Long YES</strong> and <strong>Short YES</strong>. Long NO is equivalent to Short YES, and Short NO is equivalent to Long YES; all directions net into the same position. Prices in the ticket, order book and chart are YES prices.</p> },
        { id: "types", title: "Order types", body: <><Table rows={[
          ["Type", "Behaviour"],
          ["Market", "An IOC priced from visible depth plus 0.005 for movement, never more than 0.020 beyond the best price. Any unfilled remainder is cancelled"],
          ["Limit", "Matches available liquidity at the limit price or better, then rests the remainder until filled, cancelled or expired"],
          ["IOC", "Immediate or cancel. Matches available liquidity and cancels any remainder"],
          ["Post only", "Rests on the book without matching. Rejected if any part would match on entry"],
        ]} />
          <p>The order type, <strong>Reduce only</strong> and expiry are set under the <strong>Order type</strong> selector in the ticket.</p>
        </> },
        { id: "price-size", title: "Price and size", body: <>
          <p>Prices range from 0.001 to 0.999. Size is entered in claims with up to three decimal places; the minimum is 0.001 claim (one <em>lot</em>). For a buy, the price is the maximum accepted; for a sell, the minimum.</p>
          <p>A fully backed buy costs <strong>size × price</strong>. A fully backed sell requires <strong>size × (1 − price)</strong>. Leveraged requirements are set by the margin model; see <Link href="/docs/leverage">Leverage and margin</Link>.</p>
        </> },
        { id: "preview", title: "Order preview", body: <>
          <p>Before signing, the ticket requests a contract preview of the exact order. The preview reports:</p>
          <ul>
            <li>whether the order opens, increases, reduces, closes or reverses the position;</li>
            <li>the largest admissible size at the current ledger;</li>
            <li>the required margin and the account value under YES and NO after the order;</li>
            <li>the fee cap reserved for the order (fees are currently zero).</li>
          </ul>
          <p>The preview is re-evaluated at submission, so an outdated quote cannot be signed.</p>
        </> },
        { id: "max", title: "Max", body: <p><strong>Max</strong> performs a bounded search for the largest admissible order at the entered price, using a single ledger. If the search does not complete, it returns the largest size it verified.</p> },
        { id: "leverage", title: "Leverage and funding", body: <>
          <p>For a new position, the ticket provides a leverage selector from 1× up to the market&apos;s current cap. Leverage above 1× requires a live mark. The ticket computes the collateral the order needs at the chosen leverage, adding a 1% buffer for leveraged orders, and compares it with the market balance.</p>
          <p>If the market balance is insufficient, the shortfall is funded from the free vault and wallet in the same flow, with deposit and allocate added ahead of the order. All steps are listed and the funding amount must be acknowledged before signing. For an existing position, a shortfall reported by the contract preview is funded the same way.</p>
          <p>The contract preview remains authoritative; the ticket&apos;s collateral calculation is an estimate of what the preview will accept.</p>
        </> },
        { id: "leverage-sizing", title: "Leverage sizing", body: <>
          <p>For an existing position, the ticket can size an order to a target leverage, measured against the live mark and adjusted for the spread. The order is sized so the <em>resulting</em> position reaches the target. On the opposite side, the order reduces toward the target and never reverses the position.</p>
          <p>Leverage sizing requires a live mark, Reduce only disabled and no open orders.</p>
        </> },
        { id: "reduce-only", title: "Reduce only", body: <>
          <p>A <strong>Reduce only</strong> order can decrease the position but cannot increase or reverse it. Only reduce-only orders are accepted during the final hour before resolution.</p>
          <Note>A reduction cannot cross zero. To move from long to short, close the long position first, then open the short as new exposure.</Note>
        </> },
        { id: "expiry", title: "Expiry", body: <p>Resting orders accept an optional expiry ledger, after which the order can no longer fill. Without an expiry, the order rests until filled or cancelled.</p> },
        { id: "open-orders", title: "Margin for open orders", body: <>
          <p>Resting orders consume margin before they fill. Admission assumes every resting order may fill at its worst limit and requires the account to support all of them simultaneously.</p>
          <p>Cancelling an order releases its margin. <strong>Cancel all</strong> also resets the account&apos;s order epoch, which clears conservative bounds that individual cancellations can leave in place.</p>
        </> },
        { id: "rejections", title: "Rejection reasons", body: <>
          <Table rows={[
            ["Reason", "Description"],
            ["Insufficient margin", "Required initial margin exceeds account equity, including open orders"],
            ["Market coverage", "The reserve cannot cover additional leveraged exposure"],
            ["Account deficit cap", "The account's worst-case deficit would exceed the per-account limit"],
            ["Full backing required", "The market is in bootstrap or the final-day window"],
            ["Reduce only", "The market is restricted to reductions, or halted"],
            ["Accounting update", "An hourly epoch update is in progress"],
            ["Post only crosses", "A Post only order would match on entry"],
          ]} />
          <p>The ticket displays the contract&apos;s rejection reason.</p>
        </> },
      ],
    },
    {
      slug: "collateral",
      title: "Collateral and balances",
      summary: "Collateral locations, funding, release and withdrawal.",
      sections: [
        { id: "balances", title: "Balances", body: <>
          <Table rows={[
            ["Balance", "Location", "Usage"],
            ["Wallet", "The user's address", "Unrestricted"],
            ["Free vault", "The vault contract, not yet in a market", "Allocation to a market, or withdrawal to the wallet"],
            ["Market balance", "The vault contract, allocated to one market", "Margin for positions and orders in that market"],
          ]} />
          <p>Markets are <strong>isolated</strong>. Collateral allocated to one market cannot cover losses in another, and a liquidation in one market does not affect any other.</p>
        </> },
        { id: "funding", title: "Funding a market", body: <>
          <p>A market can be funded in two ways:</p>
          <ul>
            <li><strong>From the order ticket.</strong> When an order needs more collateral than the market balance holds, the ticket adds the funding transactions ahead of the order. See <Link href="/docs/orders#leverage">Leverage and funding</Link>.</li>
            <li><strong>Manually.</strong> Use <strong>Manage collateral</strong> in the Balances panel to deposit and allocate a chosen amount.</li>
          </ul>
          <p>In both cases, free vault balance is applied before wallet balance.</p>
          <p>If a step fails, the feedback lists each confirmed step with its explorer link. A retry resumes from the free vault balance.</p>
          <Note>Funding is unavailable during accounting maintenance, such as an hourly epoch update, and is re-checked before each step. Withdrawal of free vault balance remains available.</Note>
        </> },
        { id: "releasable", title: "Releasable balance", body: <>
          <p><strong>Releasable</strong> is the amount of market balance the contract permits returning to the free vault at the current ledger. For an account with no position and no orders, this is the full balance. For a leveraged account, release must leave the account above initial margin, including open orders, final-day backing and market coverage requirements.</p>
          <p>Release requires a fresh index price, including for flat accounts. Free vault balance can be withdrawn regardless.</p>
        </> },
        { id: "release-withdraw", title: "Release and withdrawal", body: <>
          <p>Returning collateral to the wallet takes two transactions: <strong>release</strong> (market to free vault) and <strong>withdraw</strong> (free vault to wallet). Keeping these separate allows collateral to remain in the vault for reallocation.</p>
          <p>After a full <strong>Close position</strong>, the terminal offers to perform release and withdrawal in sequence.</p>
        </> },
        { id: "account-model", title: "Account model", body: <p>Within a market, an account consists of two values: cash and position. A leveraged long purchases more claims than its deposit covers, so its cash is negative while the position offsets it. Negative cash is not a debt. Solvency is measured by <strong>equity</strong>: cash plus the position valued at the mark.</p> },
      ],
    },
    {
      slug: "positions",
      title: "Positions and P&L",
      summary: "Position fields, closing positions and P&L calculation.",
      sections: [
        { id: "fields", title: "Position fields", body: <>
          <p>The Position tab opens with <strong>Your money</strong>: the account&apos;s current value in the market and its profit or loss since funding, followed by these fields:</p>
          <Table rows={[
            ["Field", "Definition"],
            ["Position", "Claims held, long or short"],
            ["Average entry", "Weighted-average YES price of the open position; requires indexer history"],
            ["Mark now", "Current YES mark price"],
            ["Leverage", "Exposure divided by equity"],
            ["Before liquidation", "Equity above maintenance margin. Fully backed positions show Fully backed"],
            ["If YES / if NO", "Account value at settlement under each outcome"],
            ["Funding accrued", "Funding already included in the balance; positive values are paid"],
            ["Health", "Account margin status; see Health and liquidation"],
          ]} />
          <p>A value chart shows the account value sampled over time. Samples are recorded while the market page is open and are stored on the current device only.</p>
          <p>Margin, funding and premium details are available under <strong>Margin & funding details</strong>. Grace periods and liquidation warnings are always displayed.</p>
        </> },
        { id: "closing", title: "Closing and reducing", body: <>
          <p><strong>Close position</strong> and <strong>Reduce 50%</strong> prepare a reduce-only order in the ticket for review. The limit price is set at the level where visible depth covers the size, with 0.005 for movement, and never more than 0.020 from the best price.</p>
          <p>If depth is insufficient, part of the position may remain open. The result shows filled and remaining quantity.</p>
        </> },
        { id: "pnl", title: "P&L calculation", body: <>
          <p>Profit or loss is the current account value minus net collateral allocated to the market (allocations less releases). Net allocation is taken from indexer history when it is complete. Otherwise, it is taken from deposits recorded in the current browser, and the panel labels it accordingly. If neither source is available, P&L is reported as unavailable.</p>
          <p>Average entry is computed from actual fills and is never inferred from collateral or the current mark. Funding and premium are included in account value as they accrue and are not deducted separately.</p>
        </> },
        { id: "portfolio", title: "Portfolio", body: <>
          <p><Link href="/portfolio">Portfolio</Link> summarizes the selected wallet across all markets:</p>
          <Table rows={[
            ["Summary", "Definition"],
            ["In markets", "Total value of all funded market accounts"],
            ["Profit / loss", "Total P&L since funding, across markets with deposit history"],
            ["Ready to trade", "Wallet balance plus free vault balance"],
          ]} />
          <p>Below the summary, each market is listed with status, net position, value, P&L, value if YES / NO, health and releasable balance. Markets that cannot be read are reported rather than omitted.</p>
        </> },
      ],
    },
    {
      slug: "spot",
      title: "YES and NO tokens",
      summary: "Buying and selling a market's YES and NO tokens on AXIS.",
      sections: [
        { id: "overview", title: "Overview", body: <>
          <p>Every market has a YES token and a NO token. They are ordinary Stellar tokens that you hold in your own wallet, and they trade against USDC on <a href="https://axis.markets" target="_blank" rel="noreferrer">AXIS</a>, an order-book exchange on Stellar.</p>
          <p>There is no leverage, margin, funding or liquidation. After resolution, winning tokens are redeemed for USDC. The YES price on AXIS is also the index for the leveraged market.</p>
        </> },
        { id: "pairs", title: "Minting and redeeming pairs", body: <>
          <p>One YES token and one NO token together are always worth exactly 1 USDC:</p>
          <Table rows={[
            ["Operation", "You give", "You get", "Available"],
            ["Mint pairs", "1 USDC", "1 YES + 1 NO", "Until the event halts or the issuance cap is reached"],
            ["Redeem pairs", "1 YES + 1 NO", "1 USDC", "Until the outcome is final"],
          ]} />
          <p>The USDC stays in the contract that issued the tokens, so every token is fully backed.</p>
        </> },
        { id: "orders", title: "Order types", body: <>
          <Table rows={[
            ["Type", "Behaviour"],
            ["Market", "Fills immediately against orders on AXIS, up to your slippage limit of 0.5%, 1% or 2%. Anything left is cancelled"],
            ["Limit", "Rests on AXIS until it fills, you cancel it, or the event time arrives. Your tokens stay in your wallet, and AXIS can take only the amount you approved"],
          ]} />
          <p>Prices are shown in cents (56.3¢ is 0.563). The approval and the order are signed together in one transaction.</p>
          <Note>Because a resting order leaves tokens in your wallet, it stops filling if you spend them elsewhere.</Note>
        </> },
        { id: "resolution", title: "After resolution", body: <p>Once the event halts, new orders are disabled. You can still cancel orders and redeem pairs. After the outcome is final, the market&apos;s Resolution panel shows <strong>Redeem</strong>, which pays winning tokens out in USDC. If the outcome is INVALID, each token redeems for its share of the captured price.</p> },
      ],
    },
  ],
};
