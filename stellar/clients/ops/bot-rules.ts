// The trading bot's decisions, kept apart from keys and the network so they can be tested.
// Prices are ticks of the YES token (1 to 999, one tick is 0.001). Sizes are whole claims.

export interface Settings {
  /** Most claims the bot may hold net on either side. */
  maxClaims: number
  /** Room kept free for swings around the centre, in ticks. More than the largest swing. */
  wander: number
  /** How far from the centre a swing turns, in ticks. */
  swing: [min: number, max: number]
  /** How fast the centre may move towards the estimate, in ticks an hour. */
  glidePerHour: number
  /** Trade only when the price is at least this far from the target. The maker's own spread is 10 ticks each way. */
  minGap: number
  tradeClaims: [min: number, max: number]
  waitSecs: [min: number, max: number]
  /** Most USDC changing hands in this market in 24 hours. */
  dailyUsdc: number
}

/** The market maker moves its price one tick for every five claims it sells or buys (quote-rules.ts). */
const CLAIMS_PER_TICK = 5
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const between = ([lo, hi]: [number, number], random: number) => lo + (hi - lo) * random

export function checkSettings(s: Settings) {
  const range = ([lo, hi]: [number, number]) => lo > 0 && hi >= lo
  if (!(s.maxClaims > 0 && s.wander >= 0 && s.minGap > 10 && s.dailyUsdc > 0 && range(s.tradeClaims) && range(s.waitSecs) && range(s.swing) && s.swing[1] < s.wander && s.glidePerHour > 0 && s.tradeClaims[0] >= 1))
    throw new Error('Bot settings are out of range')
  if (s.wander * CLAIMS_PER_TICK >= s.maxClaims) throw new Error('maxClaims is too small for this wander')
}

/** The standard normal distribution function (Abramowitz and Stegun 7.1.26, error below 1.5e-7). */
export function normal(z: number): number {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x)
  const tail = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x) / 2
  return z >= 0 ? 1 - tail : tail
}

/** Chance that a price ends above `strike`, if it moves at random with this daily volatility. */
export function chanceAbove(price: number, strike: number, dailyVol: number, days: number): number {
  if (![price, strike, dailyVol, days].every((x) => x > 0 && Number.isFinite(x))) throw new Error('The price estimate needs positive numbers')
  const spread = dailyVol * Math.sqrt(days)
  return normal(Math.log(price / strike) / spread - spread / 2)
}

/** Typical daily move from consecutive daily closes. */
export function dailyVol(closes: readonly number[]): number {
  if (closes.length < 11) throw new Error('Too few daily closes')
  const moves = closes.slice(1).map((c, i) => Math.log(c / closes[i]!))
  return Math.sqrt(moves.reduce((n, m) => n + m * m, 0) / moves.length)
}

/** A probability as a tick. The maker quotes only between 50 and 950, so the ends stay out of reach. */
export const toTick = (chance: number) => Math.round(clamp(chance, 0.06, 0.94) * 1000)

/** One leg of the zigzag: push the price in one direction until it passes `turn`, then turn round. */
export interface Leg { up: boolean; turn: number }
/** The leg to trade now. Each turn lies a random distance from the centre, so no two swings are alike. */
export function zigzag(leg: Leg | undefined, mid: number, centre: number, [lo, hi]: [number, number], random: number): Leg {
  if (leg && (leg.up ? mid < leg.turn : mid > leg.turn)) return leg
  const up = leg ? !leg.up : mid <= centre
  return { up, turn: centre + (up ? 1 : -1) * between([lo, hi], random) }
}

/** The centre of the swings moves towards the estimate at a limited speed, so the way there is a zigzag too. */
export const glide = (centre: number, to: number, secs: number, perHour: number) => clamp(to, centre - perHour * secs / 3600, centre + perHour * secs / 3600)

/** Where the bot wants the price. An anchor that its position limit cannot reach is replaced by the nearest tick it can,
 * leaving room to drift both ways. Otherwise the bot would hit its limit and stop trading. */
export function targetTick(anchor: number, driftNow: number, mid: number, net: number, s: Settings): { target: number; reached: boolean } {
  const without = mid - net / CLAIMS_PER_TICK, reach = s.maxClaims / CLAIMS_PER_TICK - s.wander
  const centre = clamp(anchor, without - reach, without + reach)
  return { target: Math.round(clamp(centre + driftNow, 50, 950)), reached: centre === anchor }
}

export interface Level { tick: number; claims: number }
export interface Books { yes: { bid?: Level; ask?: Level }; no: { bid?: Level; ask?: Level } }
export interface Trade { token: 'yes' | 'no'; buy: boolean; tick: number; claims: number }

/** One trade towards the target, or the reason for none. To raise YES the bot first sells NO it holds, then buys YES. It
 * takes only the best price, and never pays more than its own target. */
export function decide(v: { target: number; mid: number; held: { yes: number; no: number }; usdc: number; spentToday: number; books: Books }, s: Settings, random: number): Trade | string {
  const gap = v.target - v.mid
  if (Math.abs(gap) < s.minGap) return 'price is close to the target'
  const up = gap > 0, same = up ? 'yes' : 'no', other = up ? 'no' : 'yes'
  const net = up ? v.held.yes - v.held.no : v.held.no - v.held.yes
  const selling = v.held[other] >= 1, token = selling ? other : same
  const level = selling ? v.books[token].bid : v.books[token].ask
  if (!level) return 'no order to trade with'
  // The price of YES that this trade amounts to.
  const yesTick = token === 'yes' ? level.tick : 1000 - level.tick
  if (up ? yesTick > v.target : yesTick < v.target) return 'the spread is wider than the gap'
  const claims = Math.floor(Math.min(between(s.tradeClaims, random), level.claims, s.maxClaims - net, Math.abs(gap) * CLAIMS_PER_TICK,
    selling ? v.held[token] : v.usdc * 1000 / level.tick, (s.dailyUsdc - v.spentToday) * 1000 / level.tick))
  if (claims < 1) return 'a limit is reached'
  return { token, buy: !selling, tick: level.tick, claims }
}

/** The worst price to accept. AXIS stores a bid as its inverse, rounded up, so the bid is worth a hair less than its tick and
 * a sale at exactly that tick fills nothing. One tick of room lets it fill, still at the bid's own price. */
export const limitTick = (t: Trade) => t.buy ? t.tick : Math.max(1, t.tick - 1)

/** Claims that changed hands. AXIS returns [amount sold, amount received, ...] in millionths, and calls an empty fill a success. */
export function filledClaims(buy: boolean, value: unknown): number {
  const units = Array.isArray(value) ? value[buy ? 1 : 0] : undefined
  if (typeof units !== 'bigint') throw new Error('AXIS gave no fill amount')
  return Number(units) / 1e6
}

export interface Seen { at: number; tick: number }
/** The contract stops new leverage when the index moves over 100 ticks in five minutes. The bot stays well below:
 * it first watches for a while, and does not trade when the price has already moved, whoever moved it. */
export const WINDOW_SECS = 330
/** How long the bot watches before its first trade. */
export const WARMUP_SECS = 165
const CALM_TICKS = 60
export function calm(seen: readonly Seen[], now: number): boolean {
  if (!seen[0] || now - seen[0].at < WARMUP_SECS) return false
  const start = seen.findLast((s) => now - s.at >= WINDOW_SECS) ?? seen[0]
  const ticks = seen.filter((s) => s.at >= start.at).map((s) => s.tick)
  return Math.max(...ticks) - Math.min(...ticks) <= CALM_TICKS
}

export const nextWait = (s: Settings, random: number) => Math.round(between(s.waitSecs, random))
