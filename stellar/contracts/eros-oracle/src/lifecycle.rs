//! Oracle time is in ledger seconds. Late keepers cannot move economic halt,
//! frozen exposure, or the void window. Early checks have their own TTL.
use crate::*;
use eros_interfaces::ResolvableMarketClient;
use soroban_sdk::{contractevent, contractimpl, BytesN, Env};

#[contractevent]
pub struct HaltRecorded {
    #[topic]
    pub market_id: BytesN<32>,
    pub economic_halt_at: u64,
    pub oi_halt_lots: u64,
    pub void_deadline: u64,
    pub trust_set_id: u32,
    pub globals_version: u32,
    pub early: bool,
}
#[contractevent]
pub struct ResolutionRequested {
    #[topic]
    pub market_id: BytesN<32>,
    pub requested_at: u64,
    pub request_count: u32,
}
#[contractevent]
pub struct EarlyCheckRequested {
    #[topic]
    pub market_id: BytesN<32>,
    pub at: u64,
    pub round: u32,
}
#[contractevent]
pub struct EarlyCheckCleared {
    #[topic]
    pub market_id: BytesN<32>,
    pub expired: bool,
}

fn pre_halt(state: State) -> bool {
    matches!(state, State::None | State::EarlyCheck | State::EarlyReview)
}

pub(crate) fn record_halt(e: &Env, m: &Market, r: &mut Resolution) -> Res<()> {
    let c = cfg(e);
    if c.active_trust_set_id == 0 {
        return Err(Error::NoActiveTrustSet);
    }
    let h = ResolvableMarketClient::new(e, &m.engine).halt(&r.market_id);
    let tau = m.listing.tau;
    if !h.halted
        || h.economic_halt_at != e.ledger().timestamp().min(tau)
        || h.economic_halt_at < m.listed_at
    {
        return Err(Error::EngineCallFailed);
    }
    r.halted_at = h.economic_halt_at;
    r.oi_halt_lots = h.oi_halt_lots;
    r.void_deadline = add(r.halted_at.max(tau), m.listing.void_secs.into())?;
    r.trust_set_id = c.active_trust_set_id;
    r.globals_version = c.globals_version;
    HaltRecorded {
        market_id: r.market_id.clone(),
        economic_halt_at: r.halted_at,
        oi_halt_lots: r.oi_halt_lots,
        void_deadline: r.void_deadline,
        trust_set_id: r.trust_set_id,
        globals_version: r.globals_version,
        early: r.halted_at < tau,
    }
    .publish(e);
    Ok(())
}

pub(crate) fn pending(e: &Env, m: &Market, r: &mut Resolution) -> Res<()> {
    record_halt(e, m, r)?;
    if !matches!(m.listing.feed, Feed::None) {
        transition(e, r, State::L1Pending);
    } else {
        r.l2_started_at = r.halted_at;
        transition(e, r, State::L2Pending);
    }
    Ok(())
}

#[contractimpl]
impl Oracle {
    pub fn request_early_check(env: Env, market_id: BytesN<32>) -> Result<(), Error> {
        let m = load_market(&env, &market_id)?;
        #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
        if matches!(m.listing.feed, Feed::PriceEvent(_)) {
            return Err(Error::WrongState);
        }
        m.listing.monitor.require_auth();
        let mut r = load(&env, &market_id)?;
        let at = env.ledger().timestamp();
        if r.state != State::None || at >= m.listing.tau {
            return Err(Error::WrongState);
        }
        if !ResolvableMarketClient::new(&env, &m.engine).monitor_restricted(&market_id) {
            return Err(Error::EngineCallFailed);
        }
        r.early_round = inc(r.early_round)?;
        r.early_started_at = at;
        transition(&env, &mut r, State::EarlyCheck);
        save(&env, &r);
        EarlyCheckRequested {
            market_id,
            at,
            round: r.early_round,
        }
        .publish(&env);
        Ok(())
    }

    pub fn expire_early(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let mut r = load(&env, &market_id)?;
        if !matches!(r.state, State::EarlyCheck | State::EarlyReview) {
            return Ok(false);
        }
        let m = load_market(&env, &market_id)?;
        if env.ledger().timestamp() < add(r.early_started_at, m.early_ttl_secs.into())? {
            return Ok(false);
        }
        r.early_started_at = 0;
        transition(&env, &mut r, State::None);
        save(&env, &r);
        EarlyCheckCleared {
            market_id,
            expired: true,
        }
        .publish(&env);
        Ok(true)
    }

    pub fn halt_scheduled(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let m = load_market(&env, &market_id)?;
        let mut r = load(&env, &market_id)?;
        if !pre_halt(r.state) || env.ledger().timestamp() < m.listing.tau {
            return Ok(false);
        }
        pending(&env, &m, &mut r)?;
        save(&env, &r);
        Ok(true)
    }

    pub fn request_resolution(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let m = load_market(&env, &market_id)?;
        if m.listing.feed.spec().is_none() {
            return Err(Error::NoFeed);
        }
        let mut r = load(&env, &market_id)?;
        let now = env.ledger().timestamp();
        if now < r.l1_observable_from {
            return Err(Error::TooEarly);
        }
        if pre_halt(r.state) {
            pending(&env, &m, &mut r)?;
        }
        if r.state != State::L1Pending {
            return Ok(false);
        }
        let g = globals(&env, r.globals_version)?;
        if r.last_request_at != 0
            && now < add(r.last_request_at, g.min_request_interval_secs.into())?
        {
            return Ok(false);
        }
        r.last_request_at = now;
        r.request_count = inc(r.request_count)?;
        save(&env, &r);
        ResolutionRequested {
            market_id,
            requested_at: now,
            request_count: r.request_count,
        }
        .publish(&env);
        Ok(true)
    }

    pub fn escalate_to_l2(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let mut r = load(&env, &market_id)?;
        if r.state != State::L1Pending {
            return Ok(false);
        }
        let m = load_market(&env, &market_id)?;
        #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
        if matches!(m.listing.feed, Feed::PriceEvent(_)) {
            return Ok(false);
        }
        let f = m.listing.feed.spec().ok_or(Error::NoFeed)?;
        let now = env.ledger().timestamp();
        if now < add(m.listing.tau, f.l1_timeout_secs.into())? {
            return Ok(false);
        }
        r.l2_started_at = now;
        transition(&env, &mut r, State::L2Pending);
        save(&env, &r);
        Ok(true)
    }

    pub fn open_after_deadline(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let mut r = load(&env, &market_id)?;
        if !matches!(r.state, State::L2Pending | State::Review) {
            return Ok(false);
        }
        let m = load_market(&env, &market_id)?;
        #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
        if matches!(m.listing.feed, Feed::PriceEvent(_)) {
            return Ok(false);
        }
        let due = if r.retry_opens_at != 0 {
            r.retry_opens_at
        } else {
            add(r.l2_started_at, m.listing.l2_deadline_secs.into())?
        };
        if env.ledger().timestamp() < due.max(m.listing.tau) {
            return Ok(false);
        }
        transition(&env, &mut r, State::Open);
        save(&env, &r);
        Ok(true)
    }
}
