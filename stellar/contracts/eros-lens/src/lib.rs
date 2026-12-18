//! eros-lens: read-only calls. Each runs the engine's own view at the current ledger time over the
//! vault's state; nothing is written, so clients simulate them instead of sending transactions.
#![no_std]
#![allow(clippy::too_many_arguments)] // contract entry points mirror the specification's calls

extern crate alloc;

use eros_book::{Book, Order, ASK, BID, MAX_TICK, MIN_TICK, NONE};
use eros_math::types::Side;
use eros_math::U256;
use eros_risk::state::{BASIS, INDEX, PERP};
use eros_risk::{Engine, Host, RiskError};
use eros_shell::convert::{i256, key_of, u256};
use eros_shell::generated as g;
use eros_shell::generated::EngineError;
use eros_shell::host::SorobanHost;
use eros_shell::state::BookState;
use eros_shell::types::{BookSide, LevelView, MarketState, OrderInfo, Touch};
use eros_shell::{atoms_out, init_module, Call, Res};
use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, Vec};

mod screen;
pub use screen::{DeadOrders, HealthAt, MarketTerms, ReservePosition, Screen, TraderScreen};

fn slot_of(id: u32) -> usize {
    usize::try_from(id & eros_book::SLOT_MASK).unwrap_or(0)
}

/// Orders one book view examines at most; each can sit in its own storage entry.
const MAX_SCAN: u32 = 200;

/// Whether `o`, owned by trader row `row`, can still execute: trading has not ended, the order has
/// not expired or been invalidated, and for a reduce-only order its position is unchanged.
fn fills<H: Host>(e: &Engine<'_, H>, o: &Order, row: usize) -> bool {
    let a = e.acct(row);
    e.m.acct.halted == 0
        && e.clock() < e.m.acct.scheduled_t
        && (o.expiry_slot == 0 || o.expiry_slot >= e.slot())
        && o.market_epoch == e.m.acct.market_order_epoch
        && o.account_epoch == a.order_epoch
        && (o.flags & eros_book::FLAG_REDUCE_ONLY == 0 || o.reduce_version == a.position_version)
}

/// Visit one side's resting orders, best price and oldest first, until `f` answers false.
fn walk(
    b: &BookState,
    bids: bool,
    mut f: impl FnMut(u16, u32, &Order) -> Result<bool, RiskError>,
) -> Result<(), RiskError> {
    let s = if bids { BID } else { ASK };
    for k in MIN_TICK..=MAX_TICK {
        let t = if bids {
            MAX_TICK.saturating_sub(k).saturating_add(MIN_TICK)
        } else {
            k
        };
        let i = usize::from(t.saturating_sub(1));
        if b.hdr.bits[s][i / 64] & (1u64 << (i % 64)) == 0 {
            continue;
        }
        let mut n = b.levels[usize::from(t)][s].head;
        while n != 0 {
            let o = &b.orders[slot_of(n)];
            if !f(t, n, o)? {
                return Ok(());
            }
            n = o.next;
        }
    }
    Ok(())
}

fn info(n: u32, o: &Order, current: bool) -> OrderInfo {
    OrderInfo {
        id: (u32::from(o.gen) << eros_book::SLOT_BITS) | n,
        trader: o.owner,
        is_buy: o.is_buy(),
        reduce_only: o.flags & eros_book::FLAG_REDUCE_ONLY != 0,
        tick: o.tick.into(),
        lots: o.size,
        expiry_ledger: o.expiry_slot,
        current,
    }
}

fn side(env: &Env, id: &BytesN<32>, bids: bool, depth: u32) -> Res<BookSide> {
    let b = book(env, id)?;
    read(env, id, |e| {
        let mut levels = Vec::new(env);
        let (mut left, mut complete) = (MAX_SCAN, true);
        let mut level = LevelView { tick: 0, lots: 0 };
        let depth = depth.min(MAX_LEVELS);
        walk(&b, bids, |t, _, o| {
            if level.tick != u32::from(t) {
                if level.lots != 0 {
                    levels.push_back(level.clone());
                }
                level = LevelView {
                    tick: t.into(),
                    lots: 0,
                };
                if levels.len() >= depth {
                    return Ok(false);
                }
            }
            if left == 0 {
                // A level that was only partly counted is not reported.
                level.lots = 0;
                complete = false;
                return Ok(false);
            }
            left = left.saturating_sub(1);
            if fills(e, o, e.row_of_id(o.owner)?) {
                level.lots = level.lots.saturating_add(o.size.into());
            }
            Ok(true)
        })?;
        if level.lots != 0 && levels.len() < depth {
            levels.push_back(level);
        }
        Ok(BookSide { levels, complete })
    })
}

fn state<H: Host>(b: &BookState, e: &Engine<'_, H>) -> MarketState {
    let a = &e.m.acct;
    MarketState {
        scheduled_t: a.scheduled_t,
        active: a.active != 0,
        phase: e.phase() as u32,
        claims_status: e.claims_status() as u32,
        participant_count: a.participant_count,
        epoch: a.epoch.id,
        epoch_start: a.epoch.start,
        epoch_end: a.epoch.end,
        work: a.work() as u32,
        cursor: a.cursor,
        sweep_count: a.sweep_count,
        market_order_epoch: a.market_order_epoch,
        max_fills: u32::from(b.hdr.max_fills),
        book_len: b.hdr.len,
        claims_enabled: a.claims_enabled != 0,
    }
}

#[contract]
pub struct ErosLens;

fn read<T>(
    env: &Env,
    id: &BytesN<32>,
    f: impl FnOnce(&Engine<'_, SorobanHost>) -> Result<T, RiskError>,
) -> Res<T> {
    Call::open(env)?.view(id, f)
}

fn book(env: &Env, id: &BytesN<32>) -> Res<BookState> {
    Ok(BookState::load(&Call::open(env)?.r, id))
}

/// Levels one `book_side` call returns at most.
const MAX_LEVELS: u32 = 50;
/// Halvings one `releasable` call makes at most, to stay well inside a transaction's budget.
const RELEASE_STEPS: u32 = 14;
/// Prices one `health_at` call evaluates at most.
const MAX_HEALTH_TICKS: u32 = 40;
/// Orders one `level_orders` call returns at most.
const MAX_ORDERS: u32 = 100;

#[contractimpl]
impl ErosLens {
    pub fn __constructor(env: Env, vault: Address) {
        init_module(&env, &vault);
    }

    /// The trader id of `owner` in a market; 0 when not registered.
    pub fn trader_id(env: Env, market_id: BytesN<32>, owner: Address) -> Res<u32> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        read(&env, &market_id, |e| {
            Ok(e.row_of(&k).map_or(0, eros_risk::bridge::id_of))
        })
    }

    pub fn market_state(env: Env, market_id: BytesN<32>) -> Res<MarketState> {
        let b = book(&env, &market_id)?;
        read(&env, &market_id, |e| Ok(state(&b, e)))
    }

    /// The market and, with a viewer, their account: all of it at one ledger.
    pub fn screen(env: Env, market_id: BytesN<32>, viewer: Option<Address>) -> Res<Screen> {
        let c = Call::open(&env)?;
        let b = BookState::load(&c.r, &market_id);
        let key = match &viewer {
            Some(a) => Some(key_of(a).ok_or(EngineError::BadArgument)?),
            None => None,
        };
        let (mut out, free) = c.trial(&market_id, |e| {
            let free = key.map_or(U256::ZERO, |k| e.host.user(&k).free_atoms.get());
            Ok((
                Screen {
                    ledger: env.ledger().sequence(),
                    time: env.ledger().timestamp(),
                    state: state(&b, e),
                    risk: g::MarketRiskView::of(&env, &e.market_risk_view()?),
                    settlement: g::SettlementView::of(&env, &e.settlement_status()?),
                    terms: screen::terms(&env, e)?,
                    free_atoms: 0,
                    trader: match &key {
                        Some(k) => screen::trader(&env, e, k)?,
                        None => Vec::new(&env),
                    },
                },
                free,
            ))
        })?;
        out.free_atoms = atoms_out(free)?;
        Ok(out)
    }

    /// `preview_order` as if `owner` had first added `atoms` of new collateral to the market.
    pub fn preview_funded_order(
        env: Env,
        market_id: BytesN<32>,
        owner: Address,
        atoms: i128,
        is_buy: bool,
        limit_tick: u32,
        lots: u64,
    ) -> Res<g::OrderPreview> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        let add = U256::try_from(atoms).map_err(|_| EngineError::BadArgument)?;
        let side = if is_buy { Side::Buy } else { Side::Sell };
        let tick = u16::try_from(limit_tick).map_err(|_| EngineError::BadTick)?;
        let v = Call::open(&env)?.trial(&market_id, |e| {
            if add != U256::ZERO {
                e.host.vault_credit_free(&k, add)?;
                e.vault_allocate(&k, add, false)?;
            }
            let row = e.row_of(&k).ok_or(RiskError::UnknownTrader(0))?;
            e.preview_order(eros_risk::bridge::id_of(row), side, tick, lots, false)
        })?;
        Ok(g::OrderPreview::of(&env, &v))
    }

    pub fn market_risk(env: Env, market_id: BytesN<32>) -> Res<g::MarketRiskView> {
        let v = read(&env, &market_id, |e| e.market_risk_view())?;
        Ok(g::MarketRiskView::of(&env, &v))
    }

    pub fn account_risk(env: Env, market_id: BytesN<32>, trader: u32) -> Res<g::AccountRiskView> {
        let v = read(&env, &market_id, |e| e.account_risk_view(trader))?;
        Ok(g::AccountRiskView::of(&env, &v))
    }

    pub fn preview_account(env: Env, market_id: BytesN<32>, trader: u32) -> Res<g::AccountPreview> {
        let v = read(&env, &market_id, |e| e.preview_account(trader))?;
        Ok(g::AccountPreview::of(&env, &v))
    }

    /// The trader's health now if the mark stood at each of up to 40 `ticks`. Clients search it for
    /// the price at which a position becomes liquidatable.
    pub fn health_at(
        env: Env,
        market_id: BytesN<32>,
        trader: u32,
        ticks: Vec<u32>,
    ) -> Res<Vec<HealthAt>> {
        if ticks.len() > MAX_HEALTH_TICKS {
            return Err(EngineError::BadArgument);
        }
        let list: Option<alloc::vec::Vec<u16>> =
            ticks.iter().map(|t| u16::try_from(t).ok()).collect();
        let list = list.ok_or(EngineError::BadTick)?;
        let found = read(&env, &market_id, |e| e.preview_health_at(trader, &list))?;
        let mut out = Vec::new(&env);
        for (tick, h) in ticks.iter().zip(&found) {
            out.push_back(HealthAt {
                tick,
                status: h.status as u32,
                mark_equity_q: i256(&env, h.mark_equity_q),
                mm_q: u256(&env, h.mm_q),
                im_q: u256(&env, h.im_q),
            });
        }
        Ok(out)
    }

    pub fn preview_order(
        env: Env,
        market_id: BytesN<32>,
        trader: u32,
        is_buy: bool,
        limit_tick: u32,
        lots: u64,
        reduce_only: bool,
    ) -> Res<g::OrderPreview> {
        let side = if is_buy { Side::Buy } else { Side::Sell };
        let tick = u16::try_from(limit_tick).map_err(|_| EngineError::BadTick)?;
        let v = read(&env, &market_id, |e| {
            e.preview_order(trader, side, tick, lots, reduce_only)
        })?;
        Ok(g::OrderPreview::of(&env, &v))
    }

    /// Whether `atoms` can be released now, with the rejection code when not.
    pub fn preview_release(
        env: Env,
        market_id: BytesN<32>,
        trader: u32,
        atoms: i128,
    ) -> Res<(bool, u32)> {
        let a = U256::try_from(atoms).map_err(|_| EngineError::BadArgument)?;
        read(&env, &market_id, |e| e.preview_release(trader, a)).map(|(ok, r)| (ok, r as u32))
    }

    /// Narrow the bounds of what `trader` can release, from the bounds of `screen` or of the last
    /// call. The answer is exact once both are equal.
    pub fn releasable(
        env: Env,
        market_id: BytesN<32>,
        trader: u32,
        min_atoms: i128,
        max_atoms: i128,
    ) -> Res<(i128, i128)> {
        let arg = |v| U256::try_from(v).map_err(|_| EngineError::BadArgument);
        let (lo, hi) = (arg(min_atoms)?, arg(max_atoms)?);
        let (lo, hi) = read(&env, &market_id, |e| {
            e.usable_release_steps(trader, lo, hi, RELEASE_STEPS)
        })?;
        Ok((atoms_out(lo)?, atoms_out(hi)?))
    }

    pub fn settlement(env: Env, market_id: BytesN<32>) -> Res<g::SettlementView> {
        let v = read(&env, &market_id, |e| e.settlement_status())?;
        Ok(g::SettlementView::of(&env, &v))
    }

    /// Atoms `claim` would pay `owner` now; 0 until claims open.
    pub fn claimable(env: Env, market_id: BytesN<32>, owner: Address) -> Res<i128> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        let atoms = read(&env, &market_id, |e| {
            if e.settlement_status()?.claims_enabled {
                e.claim_atoms(&k)
            } else {
                Ok(U256::ZERO)
            }
        })?;
        atoms_out(atoms)
    }

    /// (long, short) leverage ceilings now.
    pub fn leverage_caps(
        env: Env,
        market_id: BytesN<32>,
    ) -> Res<(soroban_sdk::U256, soroban_sdk::U256)> {
        let (l, s) = read(&env, &market_id, |e| e.leverage_caps())?;
        Ok((u256(&env, l), u256(&env, s)))
    }

    /// Time-weighted average of a price series (0 index, 1 perp, 2 basis) over its configured
    /// window ending at `end`.
    pub fn twap(env: Env, market_id: BytesN<32>, series: u32, end: u64) -> Res<g::Twap> {
        let v = read(&env, &market_id, |e| {
            let p = e.profile();
            let (s, w) = match series {
                0 => (INDEX, p.index_window()),
                1 => (PERP, eros_math::pricing::PERP_WINDOW),
                2 => (BASIS, p.basis_window()),
                _ => return Err(RiskError::BadState),
            };
            e.window_twap(s, end, w)
        })?;
        Ok(g::Twap::of(&env, &v))
    }

    /// The reserve's share register, and `owner`'s place in it (all zero for a non-holder).
    pub fn reserve_position(
        env: Env,
        market_id: BytesN<32>,
        owner: Address,
    ) -> Res<ReservePosition> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        let (h, redeemable, holders, total) = read(&env, &market_id, |e| {
            let h = e.rv_holder(&k).map(|i| e.holders[i]).unwrap_or_default();
            let total = e.rv.total_shares.get();
            Ok((h, e.rv_max_redeem(&k), e.rv.holder_count, total))
        })?;
        let u = |v| u256(&env, v);
        Ok(ReservePosition {
            holders,
            total_shares: u(total),
            shares: u(h.shares.get()),
            noticed_shares: u(h.noticed_shares.get()),
            notice_at: h.notice_at,
            prepared_atoms: u(h.prepared_atoms.get()),
            redeemable_shares: u(redeemable),
        })
    }

    // --------------------------------------------------------------------- book

    /// Best bid and ask that can still fill; tick 0 = none.
    pub fn best_prices(env: Env, market_id: BytesN<32>) -> Res<Touch> {
        let b = side(&env, &market_id, true, 1)?;
        let a = side(&env, &market_id, false, 1)?;
        let top = |s: &BookSide| s.levels.first().map_or((0, 0), |l| (l.tick, l.lots));
        let ((bid_tick, bid_lots), (ask_tick, ask_lots)) = (top(&b), top(&a));
        Ok(Touch {
            bid_tick,
            bid_lots,
            ask_tick,
            ask_lots,
            complete: b.complete && a.complete,
        })
    }

    /// Up to `depth` (at most 50) levels of one side with orders that can still fill.
    pub fn book_side(env: Env, market_id: BytesN<32>, bids: bool, depth: u32) -> Res<BookSide> {
        side(&env, &market_id, bids, depth)
    }

    /// `trader`'s resting orders, bids first, each side from its best price.
    pub fn open_orders(env: Env, market_id: BytesN<32>, trader: u32) -> Res<Vec<OrderInfo>> {
        let b = book(&env, &market_id)?;
        read(&env, &market_id, |e| {
            let (row, mut out) = (e.row_of_id(trader)?, Vec::new(&env));
            for bids in [true, false] {
                walk(&b, bids, |_, n, o| {
                    if o.owner == trader && fills(e, o, row) {
                        out.push_back(info(n, o, true));
                    }
                    Ok(true)
                })?;
            }
            Ok(out)
        })
    }

    /// Expired or invalidated orders that a taker would have to step over before reaching one that
    /// can fill. Each uses up one of the taker's examined orders. An order for the other side with
    /// `max_fills` = `count`, limited at `tick`, clears exactly these and trades nothing.
    pub fn dead_orders_ahead(env: Env, market_id: BytesN<32>, bids: bool) -> Res<DeadOrders> {
        let b = book(&env, &market_id)?;
        read(&env, &market_id, |e| {
            let mut out = DeadOrders { count: 0, tick: 0 };
            walk(&b, bids, |t, _, o| {
                if fills(e, o, e.row_of_id(o.owner)?) {
                    return Ok(false);
                }
                out.count = out.count.saturating_add(1);
                out.tick = t.into();
                Ok(true)
            })?;
            Ok(out)
        })
    }

    /// Up to 100 orders of one level, oldest first, starting after `after` (0 = the head).
    pub fn level_orders(
        env: Env,
        market_id: BytesN<32>,
        bids: bool,
        tick: u32,
        after: u32,
    ) -> Res<Vec<OrderInfo>> {
        let mut b = book(&env, &market_id)?;
        let t = u16::try_from(tick)
            .ok()
            .filter(|t| *t != NONE && *t <= MAX_TICK)
            .ok_or(EngineError::BadTick)?;
        let side = if bids { BID } else { ASK };
        let mut s = if after == 0 {
            b.levels[usize::from(t)][side].head
        } else {
            // The full id, so a cursor whose slot was reused is refused.
            Book::new(&mut b.hdr, &mut b.levels, &mut b.orders)
                .get_order(after)
                .filter(|o| o.tick == t && o.is_buy() == bids)
                .ok_or(EngineError::NotLive)?
                .next
        };
        read(&env, &market_id, |e| {
            let mut out = Vec::new(&env);
            while s != 0 && out.len() < MAX_ORDERS {
                let o = &b.orders[slot_of(s)];
                let row = e.row_of_id(o.owner)?;
                out.push_back(info(s, o, fills(e, o, row)));
                s = o.next;
            }
            Ok(out)
        })
    }
}
