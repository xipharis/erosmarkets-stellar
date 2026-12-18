//! eros-trade: places and cancels orders on a market's book.
#![no_std]
#![allow(clippy::too_many_arguments)] // contract entry points mirror the specification's calls

extern crate alloc;

use eros_book::{Book, OrderKind, Place};
use eros_risk::error::from_book;
use eros_risk::{Engine, RiskError};
use eros_shell::generated::EngineError;
use eros_shell::host::SorobanHost;
use eros_shell::types::PlaceArgs;
use eros_shell::{init_module, Call, Res};
use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, Vec};

pub const MAX_BATCH_PLACES: usize = 3;
/// Makers all places of one batch may examine together.
pub const MAX_BATCH_FILLS: u32 = 6;

/// A trade by the registered trader `owner`.
fn trade<T>(
    env: &Env,
    owner: &Address,
    id: &BytesN<32>,
    f: impl FnOnce(&mut Book<'_>, &mut Engine<'_, SorobanHost>, u32) -> Result<T, RiskError>,
) -> Res<T> {
    let c = Call::by(env, owner)?;
    c.run_book(id, |b, e| {
        let trader = e.trader_of(&c.key())?;
        f(b, e, trader)
    })
}

#[contract]
pub struct ErosTrade;

#[contractimpl]
impl ErosTrade {
    pub fn __constructor(env: Env, vault: Address) {
        init_module(&env, &vault);
    }

    /// The vault this module works on.
    pub fn vault(env: Env) -> Res<Address> {
        eros_shell::vault_of(&env)
    }

    /// Place an order; returns the resting order id, 0 when nothing rests.
    pub fn place_order(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        order: PlaceArgs,
    ) -> Res<u32> {
        let p = order.to_place()?;
        trade(&env, &owner, &market_id, |b, e, trader| {
            let slot = e.slot();
            b.place_order(trader, &p, slot, e).map_err(from_book)
        })
    }

    pub fn cancel(env: Env, owner: Address, market_id: BytesN<32>, order_id: u32) -> Res<()> {
        trade(&env, &owner, &market_id, |b, e, trader| {
            b.cancel(trader, order_id, e).map_err(from_book)
        })
    }

    /// Invalidate every order of `owner` at once.
    pub fn cancel_all(env: Env, owner: Address, market_id: BytesN<32>) -> Res<()> {
        trade(&env, &owner, &market_id, |b, e, trader| {
            b.cancel_all(trader, e).map_err(from_book)
        })
    }

    /// Every cancel first, then the places in order; returns one id per place.
    pub fn batch(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        cancels: Vec<u32>,
        places: Vec<PlaceArgs>,
    ) -> Res<Vec<u32>> {
        let mut ps = alloc::vec::Vec::<Place>::with_capacity(MAX_BATCH_PLACES);
        let mut steps = 0u32;
        for p in places.iter() {
            let p = p.to_place()?;
            if p.kind != OrderKind::PostOnly {
                steps = steps.saturating_add(u32::from(p.max_fills));
            }
            ps.push(p);
        }
        if ps.len() > MAX_BATCH_PLACES || steps > MAX_BATCH_FILLS {
            return Err(EngineError::BadArgument);
        }
        let cs: alloc::vec::Vec<u32> = cancels.iter().collect();
        let mut ids = [0u32; MAX_BATCH_PLACES];
        let n = ps.len();
        trade(&env, &owner, &market_id, |b, e, trader| {
            let slot = e.slot();
            b.batch(trader, &cs, &ps, slot, &mut ids[..n], e)
                .map_err(from_book)
        })?;
        Ok(Vec::from_slice(&env, &ids[..n]))
    }
}
