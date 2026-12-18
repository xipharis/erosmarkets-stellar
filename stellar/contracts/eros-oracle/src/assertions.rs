//! Only the current assertion at the venue pinned at halt can finalize a
//! market. Engine acceptance, accounting and group locks commit atomically.
use crate::*;
use eros_interfaces::{AssertionVenueClient, AssertionView, ResolvableMarketClient};
use eros_oracle_core::{bond, claim, host, types::A_MAX};
use soroban_sdk::{contractevent, contractimpl, Address, Bytes, BytesN, Env};

const ASSERTED_TRUE: u32 = 1;
const REJECTED_BOTH: u32 = 2;
pub(crate) const VOID_DEADLINE: u32 = 3;

#[contractevent]
pub struct Asserted {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub assertion_id: BytesN<32>,
    pub outcome: u32,
    pub path: Path,
    pub attempt: u32,
    pub bond: u64,
    pub liveness: u64,
    pub expires_at: u64,
    pub asserter: Address,
}
#[contractevent]
pub struct Disputed {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub assertion_id: BytesN<32>,
}
#[contractevent]
pub struct AssertionRejected {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub assertion_id: BytesN<32>,
    pub outcome: u32,
    pub rejected_mask: u32,
    pub retry_opens_at: u64,
}
#[contractevent]
pub struct GroupLock {
    #[topic]
    pub group_id: BytesN<32>,
    #[topic]
    pub market_id: BytesN<32>,
    pub locked: bool,
}
#[contractevent]
pub struct GroupConflict {
    #[topic]
    pub group_id: BytesN<32>,
    #[topic]
    pub market_id: BytesN<32>,
}
#[contractevent]
pub struct Voided {
    #[topic]
    pub market_id: BytesN<32>,
    pub reason: u32,
}
#[contractevent]
pub struct Finalized {
    #[topic]
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub reason: u32,
}

fn render(e: &Env, l: &Listing, r: &Resolution) -> Res<Bytes> {
    #[cfg(any(not(feature = "retired-price-tests"), target_family = "wasm"))]
    let price = false;
    #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
    let price = matches!(l.feed, Feed::PriceEvent(_));
    let evidence = if r.path == Path::L1 && price {
        let mut out = b"Stellar testnet PriceEvent, spec ".to_vec();
        out.extend_from_slice(&claim::hex32(
            &load_market(e, &r.market_id)?.spec_hash.to_array(),
        ));
        out
    } else if r.path == Path::L1 {
        let f = l.feed.spec().ok_or(Error::NoFeed)?.core()?;
        // Do not describe ST-06 reports as CRE attestations. This prefix is
        // shorter than the L1 evidence allowance used by the core.
        let mut out = b"Layer 1 report, value ".to_vec();
        out.extend_from_slice(&claim::hex32(&r.value_hash.to_array()));
        out.extend_from_slice(b", source ");
        out.extend_from_slice(&host::substitute(&f.url_template, &f.url_param));
        out
    } else {
        r.evidence_uri.to_alloc_vec()
    };
    let rendered = claim::render(
        &l.claim_template.to_alloc_vec(),
        &claim::Fields {
            market_id: r.market_id.to_array(),
            chain_id: &claim::hex32(&e.ledger().network_id().to_array()),
            oracle: &e
                .current_contract_address()
                .to_string()
                .to_bytes()
                .to_alloc_vec(),
            question: &l.question.to_alloc_vec(),
            rules: &l.rules.to_alloc_vec(),
            tau: l.tau,
            outcome: r
                .proposed
                .try_into()
                .map_err(|_| Error::OutcomeNotAllowed)?,
            evidence: &evidence,
            evidence_hash: r.evidence_hash.to_array(),
        },
    )
    .map_err(|_| Error::BadArgument)?;
    Ok(Bytes::from_slice(e, &rendered))
}

fn lock(e: &Env, m: &Market, g: &mut Group, locked: bool) {
    let group_id = m.listing.group_id.clone();
    let market_id = m.listing.market_id.clone();
    g.yes_lock_holder = locked.then(|| market_id.clone());
    put(e, &Key::Group(group_id.clone()), g);
    GroupLock {
        group_id,
        market_id,
        locked,
    }
    .publish(e);
}

fn unlock(e: &Env, m: &Market) -> Res<()> {
    if let Some(mut g) = registry::exclusive(e, m)? {
        if g.yes_lock_holder.as_ref() == Some(&m.listing.market_id) {
            lock(e, m, &mut g, false);
        }
    }
    Ok(())
}

fn check_attempt(r: &Resolution, outcome: u32) -> Res<()> {
    if u64::from(r.attempts) >= A_MAX {
        return Err(Error::MaxAttempts);
    }
    proposals::allowed(r, outcome)
}

fn post(e: &Env, m: &Market, r: &mut Resolution) -> Res<Id> {
    let s = trust(e, r.trust_set_id)?;
    let g = globals(e, r.globals_version)?;
    let w = Oracle::watchdog(e.clone(), s.cfg.watchdog);
    let venue = s.cfg.venue;
    let v = AssertionVenueClient::new(e, &venue);
    let now = e.ledger().timestamp();
    let fresh = bond::is_watchdog_fresh(
        now,
        w.last_heartbeat,
        g.heartbeat_max_age_secs,
        s.watchdog_revoked,
    );
    let path = match r.path {
        Path::L1 => bond::Path::L1,
        Path::L2Auto => bond::Path::L2Auto,
        Path::Reviewed => bond::Path::Reviewed,
        Path::Permissionless => bond::Path::Permissionless,
        Path::None => return Err(Error::WrongState),
    };
    let terms = m.listing.venue.core(e)?;
    let liveness = bond::liveness(path, &terms, fresh).ok_or(Error::WrongState)?;
    let expires_at = add(now, liveness)?;
    if expires_at > r.void_deadline {
        return Err(Error::ExpiryAfterVoidDeadline);
    }
    let (minimum, upstream) = v.bond_terms(&liveness);
    let bond = bond::bond_for(r.oi_halt_lots.into(), &terms, minimum.into())
        .and_then(|b| u64::try_from(b).ok())
        .ok_or(Error::Overflow)?;
    if upstream.is_some() && (minimum != m.listing.venue.min_bond || bond != minimum) {
        return Err(Error::BadVenueConfig);
    }
    let claim = render(e, &m.listing, r)?;
    let market_id = r.market_id.clone();
    let attempt = r.attempts;
    let asserter = if r.path == Path::Permissionless {
        r.proposer.clone().ok_or(Error::Unauthorized)?
    } else {
        treasury::fund(e, &market_id, &venue, bond, upstream)?;
        e.current_contract_address()
    };
    let aid = v.assert_outcome(
        &market_id,
        &asserter,
        &u64::from(attempt),
        &claim,
        &liveness,
        &bond,
    );
    r.attempts = inc(attempt)?;
    r.assertion_id = Some(aid.clone());
    r.bond = bond;
    save(e, r);
    Asserted {
        market_id,
        assertion_id: aid.clone(),
        outcome: r.proposed,
        path: r.path,
        attempt,
        bond,
        liveness,
        expires_at,
        asserter,
    }
    .publish(e);
    Ok(aid)
}

fn status(e: &Env, r: &Resolution, venue: &Address, aid: &Id) -> Res<AssertionView> {
    let a = AssertionVenueClient::new(e, venue).status_of(aid);
    if a.market_id != r.market_id
        || a.bond != r.bond
        || a.asserter
            != r.proposer
                .clone()
                .unwrap_or_else(|| e.current_contract_address())
    {
        return Err(Error::VenueMismatch);
    }
    Ok(a)
}

fn mark_disputed(e: &Env, r: &mut Resolution, aid: Id) {
    if r.state == State::Proposed {
        transition(e, r, State::Disputed);
        Disputed {
            market_id: r.market_id.clone(),
            assertion_id: aid,
        }
        .publish(e);
    }
}

fn finish(e: &Env, m: &Market, r: &mut Resolution, outcome: u32, reason: u32) -> Res<()> {
    let market_id = r.market_id.clone();
    let engine = ResolvableMarketClient::new(e, &m.engine);
    match outcome {
        1 | 2 => {
            engine.settle(&market_id, &u32::from(outcome == 1));
        }
        3 => {
            engine.settle_invalid(&market_id);
        }
        _ => return Err(Error::OutcomeNotAllowed),
    }
    if outcome == 1 {
        if let Some(mut g) = registry::exclusive(e, m)? {
            if g.yes_lock_holder.as_ref() != Some(&market_id) {
                return Err(Error::GroupYesTaken);
            }
            g.final_yes = Some(market_id.clone());
            put(e, &Key::Group(m.listing.group_id.clone()), &g);
        }
    }
    r.outcome = outcome;
    r.final_reason = reason;
    transition(e, r, State::Final);
    treasury::release(e, &market_id)?;
    Finalized {
        market_id,
        outcome,
        reason,
    }
    .publish(e);
    Ok(())
}

fn void(e: &Env, m: &Market, r: &mut Resolution, reason: u32) -> Res<()> {
    unlock(e, m)?;
    r.voided = true;
    transition(e, r, State::Voided);
    Voided {
        market_id: r.market_id.clone(),
        reason,
    }
    .publish(e);
    finish(e, m, r, 3, reason)
}

fn reject(e: &Env, m: &Market, r: &mut Resolution, aid: Id) -> Res<()> {
    let outcome = r.proposed;
    r.rejected_mask |= 1u32.checked_shl(outcome).ok_or(Error::Overflow)?;
    r.assertion_id = None;
    r.proposed = 0;
    r.proposer = None;
    r.reward_atoms = 0;
    let both = r.rejected_mask & 6 == 6;
    r.retry_opens_at = if both {
        0
    } else {
        add(e.ledger().timestamp(), m.retry_window_secs.into())?
    };
    AssertionRejected {
        market_id: r.market_id.clone(),
        assertion_id: aid,
        outcome,
        rejected_mask: r.rejected_mask,
        retry_opens_at: r.retry_opens_at,
    }
    .publish(e);
    if both {
        return void(e, m, r, REJECTED_BOTH);
    }
    unlock(e, m)?;
    transition(e, r, State::Review);
    Ok(())
}

fn apply_venue(e: &Env, m: &Market, r: &mut Resolution, aid: Id) -> Res<FinalizeStatus> {
    let venue = trust(e, r.trust_set_id)?.cfg.venue;
    // A third party may already have settled it. The persisted verdict is authoritative.
    // A paused or failing upstream must not block the independent void deadline.
    let _ = AssertionVenueClient::new(e, &venue).try_try_settle(&aid);
    let a = status(e, r, &venue, &aid)?;
    if !a.settled {
        if a.disputer.is_none() {
            return Ok(FinalizeStatus::NotReady);
        }
        mark_disputed(e, r, aid);
        return Ok(FinalizeStatus::Disputed);
    }
    if !a.truthful {
        treasury::book(e, r, &venue, 1)?;
        reject(e, m, r, aid)?;
        return Ok(FinalizeStatus::Rejected);
    }
    finish(e, m, r, r.proposed, ASSERTED_TRUE)?;
    if r.path == Path::Permissionless {
        treasury::reward(e, r)?;
    } else {
        treasury::book(e, r, &venue, if a.unpaid == 0 { 0 } else { 3 })?;
    }
    Ok(FinalizeStatus::Final)
}

#[contractimpl]
impl Oracle {
    pub fn assert_proposal(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let mut r = load(&env, &market_id)?;
        if r.state != State::Proposed || r.assertion_id.is_some() {
            return Ok(false);
        }
        check_attempt(&r, r.proposed)?;
        let m = load_market(&env, &market_id)?;
        if r.proposed == 1 {
            if let Some(mut g) = registry::exclusive(&env, &m)? {
                if g.final_yes.is_some() {
                    r.proposed = 0;
                    r.retry_opens_at = add(env.ledger().timestamp(), m.retry_window_secs.into())?;
                    transition(&env, &mut r, State::Review);
                    save(&env, &r);
                    GroupConflict {
                        group_id: m.listing.group_id,
                        market_id,
                    }
                    .publish(&env);
                    return Ok(false);
                }
                if g.yes_lock_holder.is_some() {
                    return Ok(false);
                }
                lock(&env, &m, &mut g, true);
            }
        }
        post(&env, &m, &mut r)?;
        Ok(true)
    }

    pub fn propose_permissionless(
        env: Env,
        market_id: BytesN<32>,
        proposer: Address,
        outcome: u32,
        uri: Bytes,
        evidence_hash: BytesN<32>,
    ) -> Result<BytesN<32>, Error> {
        if proposer == env.current_contract_address() {
            return Err(Error::Unauthorized);
        }
        proposer.require_auth();
        let mut r = load(&env, &market_id)?;
        let m = load_market(&env, &market_id)?;
        if r.state != State::Open {
            return Err(Error::WrongState);
        }
        check_attempt(&r, outcome)?;
        proposals::check_uri(&uri)?;
        if evidence_hash == zero(&env) {
            return Err(Error::BadPayload);
        }
        if outcome == 1 {
            if let Some(mut g) = registry::exclusive(&env, &m)? {
                if g.yes_lock_holder.is_some() {
                    return Err(Error::GroupYesTaken);
                }
                lock(&env, &m, &mut g, true);
            }
        }
        r.proposer = Some(proposer);
        r.reward_atoms = globals(&env, r.globals_version)?
            .proposer_reward_atoms
            .try_into()
            .map_err(|_| Error::Overflow)?;
        proposals::propose(
            &env,
            &mut r,
            outcome,
            Path::Permissionless,
            evidence_hash,
            uri,
        );
        post(&env, &m, &mut r)
    }

    pub fn sync_assertion(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let mut r = load(&env, &market_id)?;
        if r.state != State::Proposed {
            return Ok(false);
        }
        let Some(aid) = r.assertion_id.clone() else {
            return Ok(false);
        };
        let venue = trust(&env, r.trust_set_id)?.cfg.venue;
        if status(&env, &r, &venue, &aid)?.disputer.is_none() {
            return Ok(false);
        }
        mark_disputed(&env, &mut r, aid);
        save(&env, &r);
        Ok(true)
    }

    pub fn finalize_market(env: Env, market_id: BytesN<32>) -> Result<FinalizeStatus, Error> {
        let mut r = load(&env, &market_id)?;
        if !matches!(r.state, State::Proposed | State::Disputed) {
            return Ok(FinalizeStatus::NotReady);
        }
        let Some(aid) = r.assertion_id.clone() else {
            return Ok(FinalizeStatus::NotReady);
        };
        let m = load_market(&env, &market_id)?;
        let status = apply_venue(&env, &m, &mut r, aid)?;
        if status != FinalizeStatus::NotReady {
            save(&env, &r);
        }
        Ok(status)
    }

    pub fn void_market(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let mut r = load(&env, &market_id)?;
        if r.state == State::Final
            || r.void_deadline == 0
            || env.ledger().timestamp() < r.void_deadline
        {
            return Ok(false);
        }
        let m = load_market(&env, &market_id)?;
        if let Some(aid) = r.assertion_id.clone() {
            apply_venue(&env, &m, &mut r, aid)?;
        }
        if r.state != State::Final {
            if let Some(aid) = &r.assertion_id {
                let venue = trust(&env, r.trust_set_id)?.cfg.venue;
                // A reclaim is not a verdict. Only a completed transfer can
                // restore spendable assertion principal at the void deadline.
                let returned = matches!(
                    AssertionVenueClient::new(&env, &venue).try_assertion_refunded(aid),
                    Ok(Ok(true))
                );
                treasury::book(&env, &r, &venue, if returned { 0 } else { 2 })?;
            }
            void(&env, &m, &mut r, VOID_DEADLINE)?;
        }
        save(&env, &r);
        Ok(true)
    }
}
