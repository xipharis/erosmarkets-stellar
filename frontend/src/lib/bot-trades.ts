// Our automated testnet traders (`stellar/clients/ops/bot.ts`) keep prices moving. They are not people, so the app says so.
type Parties = { maker: string; taker: string };
export const isBotTrade = (t: Parties, bots: ReadonlySet<string>) => bots.has(t.maker) || bots.has(t.taker);
export const withoutBots = <T extends Parties>(trades: readonly T[], bots: ReadonlySet<string>): T[] => trades.filter((t) => !isBotTrade(t, bots));
