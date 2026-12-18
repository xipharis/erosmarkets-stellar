//! eros-engine: the life of a market from listing to claims. It implements the interface the oracle
//! lists and resolves markets through; trading is in `eros-trade`, liquidation and prices in
//! `eros-keeper`, and all state in `eros-vault`.
#![no_std]
#![allow(clippy::too_many_arguments)] // contract entry points mirror the specification's calls

extern crate alloc;

use eros_interfaces::{EngineListing, HaltInfo, OutcomeSource, OutcomeState, ResolvableMarket};
use eros_math::pricing::PricingProfile;
use eros_math::U256;
use eros_risk::error::from_book;
use eros_risk::sampler::EngineSettings;
use eros_risk::state::{ListingS, ParamsS};
use eros_risk::RiskError;
use eros_shell::convert::{from_u256, key_of, u256};
use eros_shell::generated::EngineError;
use eros_shell::host::{digest, observation_domain};
use eros_shell::types::{listing_pod, Progress};
use eros_shell::{init_module, ok, Call, Res};
use soroban_sdk::{contract, contractevent, contractimpl, Address, Bytes, BytesN, Env};

/// Makers one taker may examine.
pub const DEFAULT_MAX_FILLS: u8 = 8;
/// Taker-cap halvings per call, shared by every place of a batch.
pub const MAX_HALVINGS: u64 = 8;
/// Rollover pages (of 32 participants) one `roll_pages` call runs.
pub const MAX_ROLL_PAGES: u32 = 1;

#[contractevent(topics = ["market_deployed"])]
pub struct MarketDeployed {
    #[topic]
    pub market_id: BytesN<32>,
    pub listing_hash: BytesN<32>,
    pub scheduled_t: u64,
}

#[contractevent(topics = ["rollover"])]
pub struct RolloverAdvanced {
    #[topic]
    pub market_id: BytesN<32>,
    pub epoch: u64,
    pub cursor: u64,
    pub count: u64,
    pub pages: u32,
    pub completed: bool,
}

#[contract]
pub struct ErosEngine;

#[contractimpl]
impl ErosEngine {
    pub fn __constructor(env: Env, vault: Address) {
        init_module(&env, &vault);
    }

    /// The vault this module works on.
    pub fn vault(env: Env) -> Res<Address> {
        eros_shell::vault_of(&env)
    }

    /// Open the first epoch (governance).
    pub fn activate_market(env: Env, market_id: BytesN<32>) -> Res<()> {
        let c = Call::by_role(&env, |g| g.governance)?;
        c.run(&market_id, |e| e.activate_market(&c.key()))
    }

    pub fn activate_pricing(env: Env, market_id: BytesN<32>) -> Res<()> {
        Call::open(&env)?.run(&market_id, |e| e.activate_pricing())
    }

    /// Bring one account's funding and premium up to date.
    pub fn touch(env: Env, market_id: BytesN<32>, trader: u32) -> Res<()> {
        Call::open(&env)?.run(&market_id, |e| {
            e.risk_begin_action()?;
            e.touch(trader)
        })
    }

    /// Close the ended epoch and start the participant sweep.
    pub fn begin_rollover(env: Env, market_id: BytesN<32>) -> Res<()> {
        Call::open(&env)?.run(&market_id, |e| e.begin_rollover())
    }

    /// Sweep up to `maximum` (at most 32) participants; true once all are swept.
    pub fn roll_page(env: Env, market_id: BytesN<32>, maximum: u32) -> Res<bool> {
        let n = u8::try_from(maximum).map_err(|_| EngineError::InvalidBounds)?;
        Call::open(&env)?.run(&market_id, |e| e.roll_page(n))
    }

    /// Open the next epoch after a completed sweep.
    pub fn finish_rollover(env: Env, market_id: BytesN<32>) -> Res<()> {
        Call::open(&env)?.run(&market_id, |e| e.finish_rollover())
    }

    /// The three rollover calls in one: begin when `expected_work` is 0, then up to `max_pages` pages of
    /// 32 participants, then finish. The expected values must match the market. True when done.
    pub fn roll_pages(
        env: Env,
        market_id: BytesN<32>,
        expected_epoch: u64,
        expected_work: u32,
        expected_cursor: u64,
        max_pages: u32,
    ) -> Res<bool> {
        if max_pages == 0 || max_pages > MAX_ROLL_PAGES || expected_work > 1 {
            return Err(EngineError::InvalidBounds);
        }
        const SWEEPING: u32 = eros_math::types::AccountingState::RolloverSweep as u32;
        let out = Call::open(&env)?.run(&market_id, |e| {
            let a = &e.m.acct;
            if a.epoch.id != expected_epoch
                || a.work() as u32 != expected_work
                || a.cursor != expected_cursor
            {
                return Ok(Err(EngineError::StaleSnapshot));
            }
            if expected_work == 0 {
                e.begin_rollover()?;
            }
            let (mut next, count) = (e.m.acct.cursor, e.m.acct.sweep_count);
            if e.m.acct.work() as u32 != SWEEPING || next > count {
                return Ok(Err(EngineError::InvalidProgress));
            }
            let mut pages = 0u32;
            while next < count && pages < max_pages {
                let wanted = next.saturating_add(32).min(count);
                let done = e.roll_page(32)?;
                next = e.m.acct.cursor;
                if next != wanted || done != (next == count) {
                    return Ok(Err(EngineError::InvalidProgress));
                }
                pages = pages.saturating_add(1);
            }
            let completed = next == count;
            if completed {
                e.finish_rollover()?;
            }
            Ok(Ok((next, count, pages, completed)))
        })?;
        let (cursor, count, pages, completed) = out?;
        RolloverAdvanced {
            market_id,
            epoch: expected_epoch,
            cursor,
            count,
            pages,
            completed,
        }
        .publish(&env);
        Ok(completed)
    }

    /// Reconcile accounts at the full-backing floor; returns the sweep status.
    pub fn floor_sweep(env: Env, market_id: BytesN<32>, max_accounts: u64) -> Res<u32> {
        Call::open(&env)?
            .run(&market_id, |e| e.floor_sweep(max_accounts))
            .map(u32::from)
    }

    pub fn materialize_scheduled_halt(env: Env, market_id: BytesN<32>) -> Res<()> {
        Call::open(&env)?.run(&market_id, |e| e.materialize_scheduled_halt())
    }

    pub fn prepare_snapshot_chunk(
        env: Env,
        market_id: BytesN<32>,
        max_accounts: u64,
    ) -> Res<Progress> {
        Call::open(&env)?
            .run(&market_id, |e| e.prepare_snapshot_chunk(max_accounts))
            .map(progress)
    }

    pub fn prepare_payout_chunk(
        env: Env,
        market_id: BytesN<32>,
        max_accounts: u64,
    ) -> Res<Progress> {
        Call::open(&env)?
            .run(&market_id, |e| e.prepare_payout_chunk(max_accounts))
            .map(progress)
    }

    /// One page of reserve preparation; true once claims are open.
    pub fn finish_preparation(env: Env, market_id: BytesN<32>) -> Res<bool> {
        Call::open(&env)?.run(&market_id, |e| e.finish_preparation())
    }

    /// Fix the INVALID settlement price once its window closed; returns (readiness, captured).
    pub fn capture_invalid_price(env: Env, market_id: BytesN<32>) -> Res<(u32, bool)> {
        Call::open(&env)?
            .run(&market_id, |e| e.capture_invalid_price())
            .map(|(r, c)| (r as u32, c))
    }

    pub fn request_reduce_only(
        env: Env,
        caller: Address,
        market_id: BytesN<32>,
        reason: BytesN<32>,
    ) -> Res<()> {
        let c = Call::by(&env, &caller)?;
        c.run(&market_id, |e| {
            e.request_reduce_only(&c.key(), reason.to_array())
        })
    }

    pub fn clear_reduce_only(
        env: Env,
        caller: Address,
        market_id: BytesN<32>,
        reason: BytesN<32>,
    ) -> Res<()> {
        let c = Call::by(&env, &caller)?;
        c.run(&market_id, |e| {
            e.clear_reduce_only(&c.key(), reason.to_array())
        })
    }

    pub fn raise_hazards(
        env: Env,
        caller: Address,
        market_id: BytesN<32>,
        hazard0_wad_per_day: soroban_sdk::U256,
        hazard1_wad_per_day: soroban_sdk::U256,
    ) -> Res<()> {
        let c = Call::by(&env, &caller)?;
        let (h0, h1) = (
            from_u256(&hazard0_wad_per_day),
            from_u256(&hazard1_wad_per_day),
        );
        c.run(&market_id, |e| e.raise_hazards(&c.key(), h0, h1))
    }

    /// Stage a risk profile for the next epoch (governance). `params` is the packed
    /// `eros_risk::state::ParamsS` layout.
    pub fn stage_risk_params(env: Env, market_id: BytesN<32>, params: Bytes) -> Res<()> {
        let c = Call::by_role(&env, |g| g.governance)?;
        let mut p: alloc::boxed::Box<ParamsS> = bytemuck::zeroed_box();
        let out = bytemuck::bytes_of_mut(&mut *p);
        if usize::try_from(params.len()) != Ok(out.len()) {
            return Err(EngineError::BadArgument);
        }
        params.copy_into_slice(out);
        c.run(&market_id, |e| e.stage_risk_params(&c.key(), &p))
    }
}

fn progress(p: eros_risk::bridge::JobProgress) -> Progress {
    Progress {
        cursor: p.cursor,
        count: p.count,
        done: p.done,
    }
}

fn hash_listing(env: &Env, l: &ListingS) -> [u8; 32] {
    digest(env, &eros_risk::config::listing_parts(l))
}

/// A call the resolution authority made.
fn authority(env: &Env) -> Res<Call> {
    Call::by_role(env, |g| g.resolution_authority)
}

#[contractimpl]
impl ResolvableMarket for ErosEngine {
    fn create_market(env: Env, listing: EngineListing, listing_hash: BytesN<32>) {
        let out = create(&env, &listing, &listing_hash);
        ok(&env, out);
    }

    fn listing_hash(env: Env, listing: EngineListing) -> BytesN<32> {
        let l = ok(&env, listing_pod(&listing));
        BytesN::from_array(&env, &hash_listing(&env, &l))
    }

    fn halt(env: Env, market_id: BytesN<32>) -> HaltInfo {
        let out = authority(&env).and_then(|c| {
            c.run(&market_id, |e| {
                e.halt(&c.key())?;
                let r = &e.m.res;
                Ok(HaltInfo {
                    halted: r.halted != 0,
                    economic_halt_at: r.economic_halt_at,
                    oi_halt_lots: u64::try_from(r.oi_halt_lots.get())
                        .map_err(|_| RiskError::Arith)?,
                })
            })
        });
        ok(&env, out)
    }

    fn settle(env: Env, market_id: BytesN<32>, y: u32) -> bool {
        let out = authority(&env).and_then(|c| {
            let y = u8::try_from(y).map_err(|_| EngineError::BadArgument)?;
            c.run(&market_id, |e| e.settle(&c.key(), y))
        });
        ok(&env, out)
    }

    fn settle_invalid(env: Env, market_id: BytesN<32>) -> bool {
        let out = authority(&env).and_then(|c| c.run(&market_id, |e| e.settle_invalid(&c.key())));
        ok(&env, out)
    }

    fn monitor_restricted(env: Env, market_id: BytesN<32>) -> bool {
        let out = Call::open(&env)
            .and_then(|c| c.view(&market_id, |e| Ok(e.market_risk_view()?.monitor_restricted)));
        ok(&env, out)
    }
}

#[contractimpl]
impl OutcomeSource for ErosEngine {
    /// The market's final result, for contracts that settle on it. The INVALID price is present
    /// once captured.
    fn outcome_state(env: Env, market_id: BytesN<32>) -> OutcomeState {
        let out = Call::open(&env).and_then(|c| c.view(&market_id, |e| e.settlement_status()));
        let v = ok(&env, out);
        let invalid =
            v.final_outcome == eros_math::types::FinalOutcome::Invalid && v.invalid_price_ready;
        OutcomeState {
            halted: v.halted,
            final_outcome: v.final_outcome as u32,
            invalid_price_wad: invalid.then(|| u256(&env, v.settlement_price_e18)),
            snapshot_id: BytesN::from_array(&env, &v.snapshot_id),
        }
    }
}

fn create(env: &Env, listing: &EngineListing, expected: &BytesN<32>) -> Res<()> {
    let g = Call::open(env)?.r.config();
    let c = Call::by(env, &g.registry)?;
    let id = &listing.market_id;
    if id.to_array() == [0; 32]
        || listing.registry != g.registry
        || listing.resolution_authority != g.resolution_authority
        || listing.governance != g.governance
        || listing.token != g.token
    {
        return Err(EngineError::InvalidListing);
    }
    let l = listing_pod(listing)?;
    let treasury = key_of(&g.treasury).ok_or(EngineError::InvalidDependency)?;
    if !eros_risk::config::validate_listing(&l)?.0 {
        return Err(EngineError::BadListing);
    }
    if hash_listing(env, &l) != expected.to_array() {
        return Err(EngineError::ListingHashMismatch);
    }
    let settings = EngineSettings {
        profile: if g.pricing_profile == PricingProfile::FastTestnet as u32 {
            PricingProfile::FastTestnet
        } else {
            PricingProfile::Production
        },
        max_halvings: MAX_HALVINGS,
        taker_fee_wad: U256::ZERO,
        market_key: id.to_array(),
        observation_domain: observation_domain(&c.r)?,
    };
    c.create(id, &mut |b, e| {
        e.init_engine(&treasury, &l, &settings)?;
        b.init(DEFAULT_MAX_FILLS, e).map_err(from_book)
    })?;
    MarketDeployed {
        market_id: id.clone(),
        listing_hash: expected.clone(),
        scheduled_t: listing.scheduled_t,
    }
    .publish(env);
    Ok(())
}
