import { chainCopy, explorerAddress } from "@/config/chain";
import { deployment } from "@/config/deployment";
import { Note, Table, type DocGroup } from "./kit";

/** Commands and answers, set apart from the prose. */
const Code = ({ children }: { children: string }) => <pre className="tnum overflow-x-auto rounded-[var(--radius-control)] border border-line bg-panel px-4 py-3 text-xs leading-6 text-fg"><code>{children}</code></pre>;

export const agents: DocGroup = {
  title: "For AI agents",
  pages: [
    {
      slug: "agents",
      title: "Paid data for agents",
      summary: "Market odds and the evidence behind results, paid per request in test USDC with x402.",
      sections: [
        { id: "overview", title: "How it works", body: <>
          <p>A trading bot can buy one answer at a time, with no account, subscription or API key. It asks for the data, gets the price back as an HTTP 402 answer, signs a USDC transfer for that amount and asks again. The data arrives with a receipt that names the Stellar transaction.</p>
          <p>The protocol is <a href="https://www.x402.org" target="_blank" rel="noreferrer">x402</a>, version 2, scheme <code>exact</code>. Each request costs 0.001 <a href={explorerAddress(deployment.risk.collateralToken)} target="_blank" rel="noreferrer">test USDC</a> on {chainCopy.network}. The payment service pays the network fee.</p>
        </> },
        { id: "endpoints", title: "Endpoints", body: <>
          <Table rows={[
            ["Request", "Price", "Answer"],
            [<code key="m">GET /api/agent/markets</code>, "Free", "Every listed market with its status, whether its prices are live, the paid addresses and the payment terms"],
            [<code key="o">GET /api/agent/markets/{"{market}"}/odds</code>, "0.001 USDC", "YES bid, ask and midpoint on AXIS, and the perpetual's index and mark with their age"],
            [<code key="e">GET /api/agent/markets/{"{market}"}/evidence</code>, "0.001 USDC", "The outcome, how it was decided, the evidence, claim text and hashes, the bond, any dispute and the transaction of each step"],
          ]} />
          <p><code>{"{market}"}</code> is the market&apos;s slug or its 32-byte id. Start with the free list: it contains everything needed for the other two.</p>
        </> },
        { id: "example", title: "Example bot", body: <>
          <p>The repository has a complete bot. It creates a throwaway test account, buys a few cents of test USDC, pays for odds and evidence within a spending limit, and checks the evidence against the contracts.</p>
          <Code>{"cd stellar/clients && npm ci\nnpx tsx examples/paid-data.ts http://localhost:3100"}</Code>
          <p>In your own code, wrap <code>fetch</code> with <code>@x402/fetch</code> and the Stellar scheme:</p>
          <Code>{`import { wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

const signer = createEd25519Signer(secretKey, "stellar:testnet");
const client = x402Client.fromConfig({
  schemes: [{ network: "stellar:testnet", client: new ExactStellarScheme(signer) }],
  spendControls: { maxAmountPerPayment: "$0.002" },
});
const answer = await wrapFetchWithPayment(fetch, client)(oddsUrl);`}</Code>
          <p>The paying account needs a USDC trustline and a USDC balance.</p>
        </> },
        { id: "freshness", title: "Live and stale odds", body: <>
          <p>Odds carry a <code>status</code> of <code>live</code> or <code>stale</code>, and <code>staleBecause</code> gives the reasons. They are live only when the YES book has both a bid and an ask and the contracts accept the current index and mark. The free list shows the same for each market, so a bot can wait instead of paying for old prices.</p>
          <p>The AXIS book is read from the chain when you ask, and <code>ledger</code> names the ledger it belongs to. When the index or mark is not current, its <code>price</code> is <code>null</code> and the last recorded observation is given separately with <code>ageSeconds</code>.</p>
        </> },
        { id: "verify", title: "Checking the evidence", body: <>
          <p>You do not have to trust the answer. Read <code>resolution(market_id)</code> on the oracle contract and compare the outcome and evidence hash. The keccak-256 hash of <code>claim.text</code> must equal the <code>claim_hash</code> that <code>status_of(assertion_id)</code> returns on the venue contract. For a data feed result, <code>feedValueHash</code> is the keccak-256 hash of the value the feed returned.</p>
          <p>The network keeps events for about a week, so an older result may have an empty timeline. The other facts stay readable from the contracts.</p>
          <Note>On testnet the reporters, committee members and dispute resolvers are test keys run by Eros. The evidence shows what they signed; it does not make them independent.</Note>
        </> },
        { id: "errors", title: "Answers without a charge", body: <>
          <p>The transfer is submitted only after the data has been read. If anything fails before that, nothing is paid.</p>
          <Table rows={[
            ["Status", "Meaning"],
            ["402", "No payment, or the payment was invalid, already used or did not settle"],
            ["404", "Unknown market or kind of data"],
            ["409", "Nothing to sell: odds after trading has ended, or evidence before it has"],
            ["503", "The data or the payment service is unavailable, or payments are not set up on this server"],
          ]} />
          <Note tone="warn"><p>If the connection drops after you have sent a payment, send the same signed request again: one signature can move the money only once. If the answer is then <code>payment_already_used</code>, the first copy was received; look for the transfer on your account before signing another.</p></Note>
        </> },
      ],
    },
  ],
};
