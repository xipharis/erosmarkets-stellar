// Where a market's price should roughly be, from public data. These are plain estimates for a test network.
import { chanceAbove, dailyVol, normal, toTick } from './bot-rules.ts'

export type Anchor =
  /** A coin's price against the strike in the market file. */
  | { kind: 'kraken'; pair: string }
  /** The Cleveland Fed's forecast of annual CPI inflation. `threshold` is the lowest unrounded percentage that means YES,
   * and `error` is an assumed typical miss of the forecast, in percentage points. */
  | { kind: 'cpi-nowcast'; month: string; threshold: number; error: number }
  | { kind: 'manual'; chance: number }

export const FED_URL = 'https://www.clevelandfed.org/-/media/files/webcharts/inflationnowcasting/nowcast_year.json'
export const krakenUrl = (pair: string) => `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(pair)}&interval=1440`

/** Kraken's daily candles: the last one is still open, so its close is the price now. */
export function fromKraken(body: any, pair: string, strike: number, now: number, tau: number) {
  const rows = body?.result?.[pair]
  if (body?.error?.length || !Array.isArray(rows) || rows.length < 32) throw new Error('Kraken: unexpected answer')
  const last = rows.at(-1), closes = rows.slice(-32, -1).map((r: string[]) => Number(r[4])), price = Number(last[4])
  if (now - Number(last[0]) > 86_400 + 600) throw new Error('Kraken: the latest candle is old')
  const vol = dailyVol(closes)
  return { tick: toTick(chanceAbove(price, strike, vol, (tau - now) / 86_400)), why: { price, dailyVol: Number(vol.toFixed(4)) } }
}

export function fromNowcast(body: any, a: { month: string; threshold: number; error: number }) {
  const month = Array.isArray(body) ? body.find((m) => m?.chart?.subcaption === a.month) : undefined
  const values = month?.dataset?.find((d: any) => d.seriesname === 'CPI Inflation')?.data?.map((d: any) => d.value).filter((v: unknown) => v !== '' && v != null)
  const forecast = Number(values?.at(-1) ?? NaN)
  if (!Number.isFinite(forecast) || !(a.error > 0)) throw new Error(`Cleveland Fed: no forecast for ${a.month}`)
  // Unlike a coin price, a forecast error is an ordinary bell curve in percentage points.
  return { tick: toTick(normal((forecast - a.threshold) / a.error)), why: { forecast: Number(forecast.toFixed(3)) } }
}

async function json(url: string) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`)
  return r.json()
}

type Found = { tick: number; why: Record<string, number> }
/** How often to ask a source, and how long its last answer stays good when it stops answering. */
const TIMES = { kraken: { every: 60, good: 900 }, 'cpi-nowcast': { every: 6 * 3600, good: 4 * 86_400 }, manual: { every: 0, good: 0 } }
const answers = new Map<string, { asked: number; at: number; found?: Found }>()

/** The anchor now. Throws when there is no recent answer, and then the bot does not trade. */
export async function anchorOf(slug: string, a: Anchor, strike: number, now: number, tau: number): Promise<Found> {
  if (a.kind === 'manual') return { tick: toTick(a.chance), why: {} }
  const { every, good } = TIMES[a.kind], last = answers.get(slug)
  if (last?.found && now - last.at < every) return last.found
  // After a failure ask again in a minute, not on every pass.
  if (last && now - last.asked < 60) { if (last.found && now - last.at < good) return last.found; throw new Error('No recent anchor') }
  try {
    const found = a.kind === 'kraken' ? fromKraken(await json(krakenUrl(a.pair)), a.pair, strike, now, tau) : fromNowcast(await json(FED_URL), a)
    answers.set(slug, { asked: now, at: now, found })
    return found
  } catch (e) {
    answers.set(slug, { asked: now, at: last?.at ?? 0, found: last?.found })
    if (last?.found && now - last.at < good) return last.found
    throw e
  }
}
