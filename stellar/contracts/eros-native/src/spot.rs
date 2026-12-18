//! A spot listing never has leverage or an early monitor. Economic halt is
//! always the listed time, including when a keeper materializes it late.
use crate::*;
use eros_interfaces::{EngineListing, HaltInfo, OutcomeSource, OutcomeState, ResolvableMarket};
use soroban_sdk::{contractevent, symbol_short, xdr::ToXdr, Bytes, U256};

#[contracttype]
#[derive(Clone)]
pub struct Spot {
    pub listing: EngineListing,
    pub listing_hash: BytesN<32>,
    pub halted: bool,
    pub halt_recorded_at: u64,
    pub snapshot_id: BytesN<32>,
    pub final_outcome: u32,
}

#[contractevent]
pub struct SpotMarketDeployed {
    #[topic]
    pub market_id: BytesN<32>,
    pub listing_hash: BytesN<32>,
    pub scheduled_t: u64,
}

#[contractevent]
pub struct SpotHalted {
    #[topic]
    pub market_id: BytesN<32>,
    pub scheduled_t: u64,
    pub snapshot_id: BytesN<32>,
}

#[contractevent]
pub struct SpotSettled {
    #[topic]
    pub market_id: BytesN<32>,
    pub final_outcome: u32,
}

pub(crate) fn read(e: &Env, id: &Id) -> Res<Spot> {
    get(e, &Key::Spot(id.clone())).ok_or(Error::NotListed)
}

fn create(e: &Env, l: EngineListing, expected: Id) -> Res<()> {
    let c = cfg(e)?;
    c.oracle.require_auth();
    let id = l.market_id.clone();
    if e.storage().persistent().has(&Key::Spot(id.clone())) {
        return Err(Error::MarketExists);
    }
    if l.registry != c.oracle || l.resolution_authority != c.oracle || l.token != c.token {
        return Err(Error::BadConfig);
    }
    let end = u128::from(l.scheduled_t).saturating_add(u128::from(l.capture_grace_secs));
    let deadline = u128::from(l.listed_at).saturating_add(u128::from(l.void_secs));
    if id == Id::from_array(e, &[0; 32])
        || end > deadline
        || !l.fallback_listed
        || l.fallback_price_wad != U256::from_u128(e, HALF)
        || Native::listing_hash(e.clone(), l.clone()) != expected
    {
        return Err(Error::BadListing);
    }
    let scheduled_t = l.scheduled_t;
    put(
        e,
        &Key::Spot(id.clone()),
        &Spot {
            listing: l,
            listing_hash: expected.clone(),
            halted: false,
            halt_recorded_at: 0,
            snapshot_id: Id::from_array(e, &[0; 32]),
            final_outcome: 0,
        },
    );
    book::init(e, &id)?;
    SpotMarketDeployed {
        market_id: id,
        listing_hash: expected,
        scheduled_t,
    }
    .publish(e);
    Ok(())
}

fn freeze(e: &Env, s: &mut Spot) -> HaltInfo {
    let t = s.listing.scheduled_t;
    if !s.halted {
        // Preserve keccak256 over two 32-byte words: market, scheduled_t.
        let id = s.listing.market_id.clone();
        let mut raw = Bytes::from_array(e, &id.to_array());
        raw.extend_from_slice(&[0; 24]);
        raw.extend_from_slice(&t.to_be_bytes());
        s.snapshot_id = e.crypto().keccak256(&raw).to_bytes();
        s.halt_recorded_at = e.ledger().timestamp();
        s.halted = true;
        put(e, &Key::Spot(id.clone()), s);
        SpotHalted {
            market_id: id,
            scheduled_t: t,
            snapshot_id: s.snapshot_id.clone(),
        }
        .publish(e);
    }
    HaltInfo {
        halted: true,
        economic_halt_at: t,
        oi_halt_lots: 0,
    }
}

fn settle(e: &Env, id: Id, outcome: u32) -> Res<bool> {
    cfg(e)?.oracle.require_auth();
    let mut s = read(e, &id)?;
    if e.ledger().timestamp() < s.listing.scheduled_t {
        return Err(Error::ScheduledHaltNotYet);
    }
    if s.final_outcome == outcome {
        return Ok(false);
    }
    if s.final_outcome != 0 {
        return Err(Error::ConflictingFinalOutcome);
    }
    freeze(e, &mut s);
    s.final_outcome = outcome;
    put(e, &Key::Spot(id.clone()), &s);
    SpotSettled {
        market_id: id,
        final_outcome: outcome,
    }
    .publish(e);
    Ok(true)
}

pub(crate) fn state(e: &Env, id: &Id) -> Res<OutcomeState> {
    let s = read(e, id)?;
    Ok(OutcomeState {
        halted: s.halted,
        final_outcome: s.final_outcome,
        invalid_price_wad: Some(U256::from_u128(e, HALF)),
        snapshot_id: s.snapshot_id,
    })
}

#[contractimpl]
impl Native {
    pub fn spot(env: Env, market_id: BytesN<32>) -> Result<Spot, Error> {
        read(&env, &market_id)
    }

    pub fn materialize_scheduled_halt(env: Env, market_id: BytesN<32>) -> Result<HaltInfo, Error> {
        let mut s = read(&env, &market_id)?;
        if env.ledger().timestamp() < s.listing.scheduled_t {
            return Err(Error::ScheduledHaltNotYet);
        }
        Ok(freeze(&env, &mut s))
    }
}

#[contractimpl]
impl ResolvableMarket for Native {
    fn create_market(env: Env, listing: EngineListing, listing_hash: BytesN<32>) {
        ok(&env, create(&env, listing, listing_hash))
    }
    fn listing_hash(env: Env, listing: EngineListing) -> BytesN<32> {
        env.crypto()
            .sha256(&(symbol_short!("spot_v1"), listing).to_xdr(&env))
            .to_bytes()
    }
    fn halt(env: Env, market_id: BytesN<32>) -> HaltInfo {
        ok(&env, cfg(&env)).oracle.require_auth();
        ok(
            &env,
            Self::materialize_scheduled_halt(env.clone(), market_id),
        )
    }
    fn settle(env: Env, market_id: BytesN<32>, y: u32) -> bool {
        let outcome = match y {
            0 => 1,
            1 => 2,
            _ => soroban_sdk::panic_with_error!(&env, Error::BadOutcome),
        };
        ok(&env, settle(&env, market_id, outcome))
    }
    fn settle_invalid(env: Env, market_id: BytesN<32>) -> bool {
        ok(&env, settle(&env, market_id, 3))
    }
    fn monitor_restricted(env: Env, market_id: BytesN<32>) -> bool {
        let _ = (env, market_id);
        false
    }
}

#[contractimpl]
impl OutcomeSource for Native {
    fn outcome_state(env: Env, market_id: BytesN<32>) -> OutcomeState {
        ok(&env, state(&env, &market_id))
    }
}
