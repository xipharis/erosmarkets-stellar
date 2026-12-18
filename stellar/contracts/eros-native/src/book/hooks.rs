//! Spot trades require full funding. No margin, leverage, fees or rounding.
//! One lot delivers 1,000 share atoms for exactly tick cash atoms.
use super::*;
use crate::balances::{add, sub};
use eros_book::{
    BookEvent, BookRiskHooks, EpochTag, OrderRequest, OrderView, StepResult, TakerPermit,
};
use eros_math::{
    types::{AdmissionMode, RejectCode, Side, StepStatus},
    U256,
};
use soroban_sdk::contractevent;

#[contractevent]
struct SpotPlaced {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    yes: bool,
    id: u32,
    trader: u32,
    is_buy: bool,
    tick: u32,
    size: u64,
    expiry_ledger: u64,
}

#[contractevent]
struct SpotCancelled {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    yes: bool,
    id: u32,
    size: u64,
    reason: u32,
}

#[contractevent]
struct SpotCancelledAll {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    yes: bool,
    trader: u32,
    epoch: u64,
}

#[contractevent]
struct SpotFill {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    yes: bool,
    maker_order: u32,
    maker: u32,
    taker: u32,
    tick: u32,
    size: u64,
}

pub(super) struct Hooks<'a> {
    pub e: &'a Env,
    pub mid: &'a Id,
    pub yes: bool,
}

fn shares(lots: u64) -> Res<u128> {
    u128::from(lots).checked_mul(1_000).ok_or(Error::Overflow)
}
fn cost(lots: u64, tick: u16) -> Res<u128> {
    u128::from(lots)
        .checked_mul(u128::from(tick))
        .ok_or(Error::Overflow)
}

impl Hooks<'_> {
    fn load(&self, row: u32) -> Res<(Address, SpotAccount)> {
        let who = balances::trader(self.e, self.mid, row)?;
        let a = balances::account(self.e, self.mid, &who)?;
        if a.trader != row {
            return Err(Error::BookInvariant);
        }
        Ok((who, a))
    }
    fn store(&self, who: &Address, a: &SpotAccount) {
        balances::save(self.e, self.mid, who, a);
    }
    fn tag(&self, a: &SpotAccount) -> EpochTag {
        EpochTag {
            market_order_epoch: 0,
            account_order_epoch: a.side(self.yes).epoch,
        }
    }
}

impl BookRiskHooks for Hooks<'_> {
    type Snap = ();
    type Error = Error;

    fn begin_action(&mut self) -> Res<()> {
        Ok(())
    }

    fn prepare_taker(
        &mut self,
        req: &OrderRequest,
        _: &(),
        mode: AdmissionMode,
    ) -> Res<(TakerPermit, RejectCode)> {
        // Check the full worst case before touching a maker. The exact
        // execution price is debited at fill, then only the rest is locked.
        let (_, a) = self.load(req.trader)?;
        if req.side == Side::Buy {
            sub(a.cash_atoms, cost(req.requested_lots, req.limit_tick)?)?;
        } else {
            sub(a.side(self.yes).free_atoms, shares(req.requested_lots)?)?;
        }
        let mut p = TakerPermit::empty(req.trader, req.side, req.limit_tick, false, mode);
        p.remaining_lots = req.requested_lots;
        Ok((p, RejectCode::None))
    }

    fn try_matched_fill(
        &mut self,
        _: &(),
        p: &mut TakerPermit,
        m: &OrderView,
        lots: u64,
    ) -> Res<StepResult> {
        let (maker_id, mut maker) = self.load(m.owner)?;
        if m.admitted_at != self.tag(&maker) {
            return Ok(StepResult::status_only(StepStatus::PruneMaker));
        }
        if m.side == p.side || m.owner == p.trader || lots == 0 {
            return Err(Error::BookInvariant);
        }
        let (taker_id, mut taker) = self.load(p.trader)?;
        let qty = shares(lots)?;
        let paid = cost(lots, m.tick)?;
        let resting = maker.side_mut(self.yes);
        let incoming = taker.side_mut(self.yes);
        if p.side == Side::Buy {
            resting.ask_atoms = sub(resting.ask_atoms, qty)?;
            incoming.free_atoms = add(incoming.free_atoms, qty)?;
            maker.cash_atoms = add(maker.cash_atoms, paid)?;
            taker.cash_atoms = sub(taker.cash_atoms, paid)?;
        } else {
            resting.bid_atoms = sub(resting.bid_atoms, paid)?;
            resting.free_atoms = add(resting.free_atoms, qty)?;
            incoming.free_atoms = sub(incoming.free_atoms, qty)?;
            taker.cash_atoms = add(taker.cash_atoms, paid)?;
        }
        self.store(&maker_id, &maker);
        self.store(&taker_id, &taker);
        p.remaining_lots = p
            .remaining_lots
            .checked_sub(lots)
            .ok_or(Error::BookInvariant)?;
        let mut r = StepResult::status_only(StepStatus::Filled);
        r.filled_lots = lots;
        r.maker_remaining_lots = m
            .remaining_lots
            .checked_sub(lots)
            .ok_or(Error::BookInvariant)?;
        Ok(r)
    }

    fn convert_permit_to_rest(
        &mut self,
        _: &(),
        p: &mut TakerPermit,
        lots: u64,
        _: u64,
    ) -> Res<(EpochTag, u64, U256)> {
        let (id, mut a) = self.load(p.trader)?;
        if p.side == Side::Buy {
            let locked = cost(lots, p.limit_tick)?;
            a.cash_atoms = sub(a.cash_atoms, locked)?;
            let side = a.side_mut(self.yes);
            side.bid_atoms = add(side.bid_atoms, locked)?;
        } else {
            let locked = shares(lots)?;
            let side = a.side_mut(self.yes);
            side.free_atoms = sub(side.free_atoms, locked)?;
            side.ask_atoms = add(side.ask_atoms, locked)?;
        }
        self.store(&id, &a);
        p.remaining_lots = p
            .remaining_lots
            .checked_sub(lots)
            .ok_or(Error::BookInvariant)?;
        Ok((self.tag(&a), 0, U256::ZERO))
    }

    fn on_unrest(
        &mut self,
        _: &(),
        owner: u32,
        tag: EpochTag,
        side: Side,
        tick: u16,
        lots: u64,
        _: U256,
    ) -> Res<()> {
        let (id, mut a) = self.load(owner)?;
        // cancel_all and claim already returned every lock in an old epoch.
        if tag != self.tag(&a) {
            return Ok(());
        }
        let pos = a.side_mut(self.yes);
        if side == Side::Buy {
            let released = cost(lots, tick)?;
            pos.bid_atoms = sub(pos.bid_atoms, released)?;
            a.cash_atoms = add(a.cash_atoms, released)?;
        } else {
            let released = shares(lots)?;
            pos.ask_atoms = sub(pos.ask_atoms, released)?;
            pos.free_atoms = add(pos.free_atoms, released)?;
        }
        self.store(&id, &a);
        Ok(())
    }

    fn cancel_all(&mut self, trader: u32) -> Res<EpochTag> {
        let (id, mut a) = self.load(trader)?;
        a.release_all(self.yes)?;
        self.store(&id, &a);
        Ok(self.tag(&a))
    }

    fn finish_taker(&mut self, _: &(), _: &TakerPermit) -> Res<()> {
        Ok(())
    }

    fn emit(&mut self, event: BookEvent) {
        let market_id = self.mid.clone();
        let yes = self.yes;
        match event {
            BookEvent::OrderPlaced {
                id,
                trader,
                tick,
                size,
                flags,
                expiry_slot,
            } => SpotPlaced {
                market_id,
                yes,
                id,
                trader,
                is_buy: flags & eros_book::FLAG_BUY != 0,
                tick: tick.into(),
                size,
                expiry_ledger: expiry_slot,
            }
            .publish(self.e),
            BookEvent::OrderCancelled { id, size, reason } => SpotCancelled {
                market_id,
                yes,
                id,
                size,
                reason: reason as u32,
            }
            .publish(self.e),
            BookEvent::AllOrdersCancelled {
                trader,
                account_epoch,
                ..
            } => SpotCancelledAll {
                market_id,
                yes,
                trader,
                epoch: account_epoch,
            }
            .publish(self.e),
            BookEvent::Fill {
                maker_order,
                maker,
                taker,
                tick,
                size,
                ..
            } => SpotFill {
                market_id,
                yes,
                maker_order,
                maker,
                taker,
                tick: tick.into(),
                size,
            }
            .publish(self.e),
            // Static eight-maker limit. Failed admissions return a typed error.
            BookEvent::MaxFillsSet { .. } | BookEvent::OrderRejected { .. } => {}
        }
    }
}
