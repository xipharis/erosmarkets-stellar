//! Each (market, YES or NO) has one independent price-time book.
mod hooks;
mod storage;

use crate::*;
use eros_book::{
    Book, BookError, Order, OrderKind, Place, ASK, BID, MAX_TICK, MIN_TICK, SLOT_BITS,
};
use hooks::Hooks;
use soroban_sdk::Vec;

const MAX_FILLS: u8 = 8;
const PAGE_SIZE: u32 = 24;

#[contracttype]
#[derive(Clone, Debug)]
pub struct SpotOrder {
    pub yes: bool,
    pub is_buy: bool,
    /// 0 limit, 1 immediate-or-cancel, 2 post-only.
    pub kind: u32,
    /// Cash atoms per 1,000 outcome atoms.
    pub tick: u32,
    /// Lots of 1,000 outcome atoms.
    pub size: u64,
    pub max_fills: u32,
    /// Inclusive, zero for no expiry.
    pub expiry_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct OrderInfo {
    pub id: u32,
    pub owner: Address,
    pub is_buy: bool,
    pub tick: u32,
    pub size: u64,
    pub expiry_ledger: u64,
    pub current: bool,
}

#[contracttype]
#[derive(Clone, Default, Debug)]
pub struct Top {
    pub bid_tick: u32,
    pub ask_tick: u32,
    pub bid_lots: u128,
    pub ask_lots: u128,
    /// False if the bounded scan did not reach the end of both best levels.
    pub complete: bool,
    /// First expired or invalidated order seen. Anyone can prune it.
    pub stale_id: u32,
}

fn err(e: BookError<Error>) -> Error {
    match e {
        BookError::Risk(e) => e,
        BookError::NotLive => Error::NotLive,
        BookError::NotOwner => Error::NotOwner,
        BookError::BadExpiry => Error::BadExpiry,
        BookError::BadMaxFills => Error::BadMaxFills,
        BookError::BadSize => Error::BadSize,
        BookError::BadTick => Error::BadTick,
        BookError::PostOnlyCrosses => Error::PostOnlyCrosses,
        BookError::NoMarket => Error::NotListed,
        BookError::MarketExists => Error::MarketExists,
        BookError::BookFull => Error::BookFull,
        BookError::Overflow => Error::Overflow,
        BookError::BatchActionLimit | BookError::BatchStepLimit => Error::BookInvariant,
    }
}

pub(crate) fn init(e: &Env, mid: &Id) -> Res<()> {
    put(e, &Key::Totals(mid.clone()), &SpotTotals::default());
    for yes in [true, false] {
        storage::run(e, mid, yes, |b| {
            b.init(MAX_FILLS, &mut Hooks { e, mid, yes }).map_err(err)
        })?;
    }
    Ok(())
}

fn place(o: &SpotOrder) -> Res<Place> {
    Ok(Place {
        kind: match o.kind {
            0 => OrderKind::Limit,
            1 => OrderKind::Ioc,
            2 => OrderKind::PostOnly,
            _ => return Err(Error::BadOrderKind),
        },
        is_buy: o.is_buy,
        reduce_only: false,
        tick: o.tick.try_into().map_err(|_| Error::BadTick)?,
        size: o.size,
        max_fills: o.max_fills.try_into().map_err(|_| Error::BadMaxFills)?,
        expiry_slot: o.expiry_ledger.into(),
    })
}

fn info(h: &Hooks, id: u32, o: &Order, closed: bool) -> Res<OrderInfo> {
    let owner = balances::trader(h.e, h.mid, o.owner)?;
    let a = balances::account(h.e, h.mid, &owner)?;
    let current = !closed
        && (o.expiry_slot == 0 || o.expiry_slot >= h.e.ledger().sequence().into())
        && o.account_epoch == a.side(h.yes).epoch;
    Ok(OrderInfo {
        id,
        owner,
        current,
        is_buy: o.is_buy(),
        tick: o.tick.into(),
        size: o.size,
        expiry_ledger: o.expiry_slot,
    })
}

fn public_id(slot: u32, o: &Order) -> u32 {
    (u32::from(o.gen) << SLOT_BITS) | slot
}

fn closed(e: &Env, mid: &Id) -> Res<bool> {
    let s = spot::read(e, mid)?;
    Ok(s.halted || e.ledger().timestamp() >= s.listing.scheduled_t)
}

// Inspect a bounded number of rows per side. Stale orders can still occupy
// slots after cancel_all, but never count as executable liquidity.
fn top_side(h: &Hooks, b: &Book, bids: bool, top: &mut Top) -> Res<(u32, u128)> {
    let side = if bids { BID } else { ASK };
    let mut left = PAGE_SIZE;
    for offset in 0..MAX_TICK {
        let tick = if bids {
            MAX_TICK.saturating_sub(offset)
        } else {
            MIN_TICK.saturating_add(offset)
        };
        let i = usize::from(tick.saturating_sub(1));
        if b.hdr.bits[side][i / 64] & (1u64 << (i % 64)) == 0 {
            continue;
        }
        let mut slot = b.levels[usize::from(tick)][side].head;
        let mut lots = 0;
        while slot != 0 {
            if left == 0 {
                top.complete = false;
                return Ok((if lots == 0 { 0 } else { tick.into() }, lots));
            }
            left = left.saturating_sub(1);
            let row = &b.orders[usize::try_from(slot).map_err(|_| Error::BookInvariant)?];
            let id = public_id(slot, row);
            if info(h, id, row, false)?.current {
                lots = balances::add(lots, row.size.into())?;
            } else if top.stale_id == 0 {
                top.stale_id = id;
            }
            slot = row.next;
        }
        if lots != 0 {
            return Ok((tick.into(), lots));
        }
    }
    Ok((0, 0))
}

#[contractimpl]
impl Native {
    pub fn place_order(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        order: SpotOrder,
    ) -> Result<u32, Error> {
        owner.require_auth();
        let (e, mid, yes) = (&env, &market_id, order.yes);
        balances::active(e, mid)?;
        let trader = balances::account(e, mid, &owner)?.trader;
        let p = place(&order)?;
        storage::run(e, mid, yes, |b| {
            b.place_order(
                trader,
                &p,
                e.ledger().sequence().into(),
                &mut Hooks { e, mid, yes },
            )
            .map_err(err)
        })
    }

    pub fn cancel(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        yes: bool,
        order_id: u32,
    ) -> Result<(), Error> {
        owner.require_auth();
        let (e, mid) = (&env, &market_id);
        let trader = balances::account(e, mid, &owner)?.trader;
        storage::run(e, mid, yes, |b| {
            b.cancel(trader, order_id, &mut Hooks { e, mid, yes })
                .map_err(err)
        })
    }

    pub fn cancel_all(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        yes: bool,
    ) -> Result<(), Error> {
        owner.require_auth();
        let (e, mid) = (&env, &market_id);
        let trader = balances::account(e, mid, &owner)?.trader;
        storage::run(e, mid, yes, |b| {
            b.cancel_all(trader, &mut Hooks { e, mid, yes })
                .map_err(err)
        })
    }

    /// Reclaim a dead slot after expiry, cancel-all, or halt. No caller can
    /// cancel another trader's executable order or redirect their funds.
    pub fn prune(env: Env, market_id: BytesN<32>, yes: bool, order_id: u32) -> Result<bool, Error> {
        let (e, mid) = (&env, &market_id);
        let closed = closed(e, mid)?;
        storage::run(e, mid, yes, |b| {
            let Some(o) = b.get_order(order_id) else {
                return Ok(false);
            };
            let mut h = Hooks { e, mid, yes };
            if info(&h, order_id, &o, closed)?.current {
                return Ok(false);
            }
            b.cancel(o.owner, order_id, &mut h).map_err(err)?;
            Ok(true)
        })
    }

    pub fn order(
        env: Env,
        market_id: BytesN<32>,
        yes: bool,
        order_id: u32,
    ) -> Result<Option<OrderInfo>, Error> {
        let (e, mid) = (&env, &market_id);
        let closed = closed(e, mid)?;
        storage::run(e, mid, yes, |b| {
            b.get_order(order_id)
                .map(|o| info(&Hooks { e, mid, yes }, order_id, &o, closed))
                .transpose()
        })
    }

    pub fn best_prices(env: Env, market_id: BytesN<32>, yes: bool) -> Result<Top, Error> {
        let (e, mid) = (&env, &market_id);
        let mut top = Top {
            complete: true,
            ..Top::default()
        };
        if closed(e, mid)? {
            return Ok(top);
        }
        storage::run(e, mid, yes, |b| {
            let hooks = Hooks { e, mid, yes };
            (top.bid_tick, top.bid_lots) = top_side(&hooks, b, true, &mut top)?;
            (top.ask_tick, top.ask_lots) = top_side(&hooks, b, false, &mut top)?;
            Ok(top)
        })
    }

    /// Up to 24 orders in FIFO order, including stale rows flagged by current.
    pub fn level_orders(
        env: Env,
        market_id: BytesN<32>,
        yes: bool,
        bids: bool,
        tick: u32,
        after: u32,
    ) -> Result<Vec<OrderInfo>, Error> {
        let (e, mid) = (&env, &market_id);
        let closed = closed(e, mid)?;
        let tick = u16::try_from(tick).map_err(|_| Error::BadTick)?;
        storage::run(e, mid, yes, |b| {
            let mut slot = if after == 0 {
                b.get_level::<Error>(bids, tick).map_err(err)?.head
            } else {
                b.get_order(after)
                    .filter(|o| o.tick == tick && o.is_buy() == bids)
                    .ok_or(Error::NotLive)?
                    .next
            };
            let mut out = Vec::new(e);
            let h = Hooks { e, mid, yes };
            while slot != 0 && out.len() < PAGE_SIZE {
                let o = &b.orders[usize::try_from(slot).map_err(|_| Error::BookInvariant)?];
                out.push_back(info(&h, public_id(slot, o), o, closed)?);
                slot = o.next;
            }
            Ok(out)
        })
    }
}
