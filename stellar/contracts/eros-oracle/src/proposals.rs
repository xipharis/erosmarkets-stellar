//! Each purpose signs SHA-256 of the XDR ScVal tuple
//! (symbol "eros_v1", purpose symbol, network id, oracle address, XDR(payload) as Bytes).
//! Evidence URIs and legacy listing hashes use keccak256 as in the core.
use crate::*;
use eros_oracle_core::types::ATOMS_PER_LOT;
use soroban_sdk::{
    contractevent, contractimpl, symbol_short, xdr::ToXdr, Address, Bytes, BytesN, Env, Symbol, Vec,
};

#[contractevent]
pub struct ProposalRecorded {
    #[topic]
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub path: Path,
    pub attempt: u32,
    pub evidence_hash: BytesN<32>,
    pub evidence_uri: Bytes,
}
#[contractevent]
pub struct ProposedL1 {
    #[topic]
    pub market_id: BytesN<32>,
    pub workflow_id: BytesN<32>,
    pub outcome: u32,
    pub observed_at: u64,
    pub value_hash: BytesN<32>,
}
#[contractevent]
pub struct PanelResultAccepted {
    #[topic]
    pub market_id: BytesN<32>,
    pub phase: u32,
    pub labels: Vec<u32>,
    pub calibrated_bps: Vec<u32>,
    pub evidence_hash: BytesN<32>,
    pub evidence_uri: Bytes,
    pub routed_to: State,
    pub not_yet: bool,
}

fn digest(e: &Env, purpose: Symbol, payload: Bytes) -> Id {
    let envelope = (
        symbol_short!("eros_v1"),
        purpose,
        e.ledger().network_id(),
        e.current_contract_address(),
        payload,
    );
    e.crypto().sha256(&envelope.to_xdr(e)).to_bytes()
}

fn verify(
    e: &Env,
    hash: &Id,
    sigs: &Vec<Signature>,
    keys: &Vec<Id>,
    revoked: &Vec<Id>,
    threshold: u32,
    err: Error,
) -> Res<()> {
    if sigs.len() < threshold {
        return Err(Error::NotEnoughSignatures);
    }
    let mut previous = zero(e);
    for sig in sigs.iter() {
        if sig.signer <= previous {
            return Err(Error::SignersNotSorted);
        }
        if !keys.contains(&sig.signer) || revoked.contains(&sig.signer) {
            return Err(err);
        }
        e.crypto()
            .ed25519_verify(&sig.signer, &hash.to_bytes(), &sig.signature);
        previous = sig.signer;
    }
    Ok(())
}

pub(crate) fn check_uri(uri: &Bytes) -> Res<()> {
    if uri.is_empty() || uri.len() > 256 {
        return Err(Error::BadPayload);
    }
    Ok(())
}

pub(crate) fn allowed(r: &Resolution, outcome: u32) -> Res<()> {
    if !(1..=3).contains(&outcome) || r.rejected_mask & (1u32 << outcome) != 0 {
        return Err(Error::OutcomeNotAllowed);
    }
    Ok(())
}

pub(crate) fn propose(e: &Env, r: &mut Resolution, outcome: u32, path: Path, hash: Id, uri: Bytes) {
    r.proposed = outcome;
    r.path = path;
    r.evidence_hash = hash.clone();
    r.evidence_uri = uri.clone();
    transition(e, r, State::Proposed);
    ProposalRecorded {
        market_id: r.market_id.clone(),
        outcome,
        path,
        attempt: r.attempts,
        evidence_hash: hash,
        evidence_uri: uri,
    }
    .publish(e);
}

fn signing_set(
    e: &Env,
    m: &Market,
    r: &Resolution,
    early: bool,
    set_id: u32,
    deadline: u64,
) -> Res<TrustSet> {
    let now = e.ledger().timestamp();
    if now > deadline {
        return Err(Error::SignatureExpired);
    }
    let expected = if early {
        if now >= m.listing.tau || now >= add(r.early_started_at, m.early_ttl_secs.into())? {
            return Err(Error::WrongState);
        }
        cfg(e).active_trust_set_id
    } else {
        r.trust_set_id
    };
    if set_id != expected {
        return Err(Error::BadPayload);
    }
    trust(e, set_id)
}

fn confident(p: &PanelResult, floor: u32, binary: bool) -> bool {
    let label = p.labels.get_unchecked(0);
    (label == 1 || label == 2 || (!binary && label == 3))
        && p.labels.iter().all(|n| n == label)
        && p.calibrated_bps.iter().all(|n| n >= floor)
}

fn auto_gate(e: &Env, m: &Market, r: &Resolution, p: &PanelResult) -> Res<bool> {
    if !confident(p, m.listing.ai.high_conf_bps, true) || p.flags != 0 || p.evidence_hash == zero(e)
    {
        return Ok(false);
    }
    let g = globals(e, r.globals_version)?;
    let category: Option<Category> = get(e, &Key::Category(m.listing.ai.category_id.clone()));
    let exposure = u128::from(r.oi_halt_lots)
        .checked_mul(ATOMS_PER_LOT)
        .ok_or(Error::Overflow)?;
    Ok(exposure <= g.review_limit_atoms
        && category.is_some_and(|c| {
            c.validated
                && c.gate_hash == p.gate_hash
                && c.validated_at <= r.halted_at
                && c.u95_bps <= g.delta_pmax_bps
                && c.sample_n >= g.n_min
        }))
}

fn panel(e: &Env, p: PanelResult, uri: Bytes, sig: BytesN<64>, strict: bool) -> Res<State> {
    let mut r = load(e, &p.market_id)?;
    let m = load_market(e, &p.market_id)?;
    let early = r.state == State::EarlyCheck;
    if r.state != State::L2Pending && (strict || !early) {
        return Err(Error::WrongState);
    }
    let s = signing_set(e, &m, &r, early, p.trust_set_id, p.deadline)?;
    check_uri(&uri)?;
    if p.phase != if early { 1 } else { 2 }
        || p.attempt != r.attempts
        || p.early_round != r.early_round
        || p.gate_hash != m.gate_hash
        || e.crypto().keccak256(&uri).to_bytes() != p.evidence_uri_hash
        || p.labels.len() != 3
        || p.calibrated_bps.len() != 3
        || p.labels.iter().any(|n| n > 4)
        || p.calibrated_bps.iter().any(|n| n > 10_000)
    {
        return Err(Error::BadPayload);
    }
    if s.attestor_revoked {
        return Err(Error::BadSignature);
    }
    let hash = digest(e, symbol_short!("panel"), (&p).to_xdr(e));
    let key = Key::PanelSeen(hash.clone());
    if e.storage().persistent().has(&key) {
        return Err(Error::AlreadySubmitted);
    }
    e.crypto()
        .ed25519_verify(&s.cfg.runner_attestor, &hash.to_bytes(), &sig);
    let not_yet = !early && p.labels.iter().filter(|n| *n == 4).count() >= 2;
    if early {
        if p.flags != 0 || confident(&p, m.listing.ai.high_conf_bps, false) {
            r.early_started_at = e.ledger().timestamp();
            transition(e, &mut r, State::EarlyReview);
        } else {
            r.early_started_at = 0;
            transition(e, &mut r, State::None);
            lifecycle::EarlyCheckCleared {
                market_id: p.market_id.clone(),
                expired: false,
            }
            .publish(e);
        }
    } else if auto_gate(e, &m, &r, &p)? {
        propose(
            e,
            &mut r,
            p.labels.get_unchecked(0),
            Path::L2Auto,
            p.evidence_hash.clone(),
            uri.clone(),
        );
    } else if strict {
        return Err(Error::GateClosed);
    } else if not_yet {
        // The only accepted response that leaves its signing round open.
        put(e, &key, &true);
    } else {
        transition(e, &mut r, State::Review);
    }
    save(e, &r);
    PanelResultAccepted {
        market_id: p.market_id,
        phase: p.phase,
        labels: p.labels,
        calibrated_bps: p.calibrated_bps,
        evidence_hash: p.evidence_hash,
        evidence_uri: uri,
        routed_to: r.state,
        not_yet,
    }
    .publish(e);
    Ok(r.state)
}

#[contractimpl]
impl Oracle {
    /// Compatibility ABI for SDK report encoders. Direct reports are disabled
    /// for every trust set, including after an irreversible production lock.
    pub fn submit_signed_report(
        env: Env,
        report: Report,
        signatures: Vec<Signature>,
        relayer: Option<Address>,
    ) -> Result<(), Error> {
        let _ = (env, report, signatures, relayer);
        Err(Error::Unauthorized)
    }

    pub fn submit_panel_result(
        env: Env,
        p: PanelResult,
        uri: Bytes,
        signature: BytesN<64>,
    ) -> Result<State, Error> {
        panel(&env, p, uri, signature, false)
    }
    pub fn submit_panel_proposal(
        env: Env,
        p: PanelResult,
        uri: Bytes,
        signature: BytesN<64>,
    ) -> Result<(), Error> {
        panel(&env, p, uri, signature, true)?;
        Ok(())
    }
    pub fn submit_reviewed_proposal(
        env: Env,
        p: ReviewedProposal,
        uri: Bytes,
        signatures: Vec<Signature>,
    ) -> Result<(), Error> {
        let mut r = load(&env, &p.market_id)?;
        let m = load_market(&env, &p.market_id)?;
        #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
        if matches!(m.listing.feed, Feed::PriceEvent(_)) {
            return Err(Error::WrongState);
        }
        let early = r.state == State::EarlyReview;
        if !early && !matches!(r.state, State::Review | State::Open) {
            return Err(Error::WrongState);
        }
        let s = signing_set(&env, &m, &r, early, p.trust_set_id, p.deadline)?;
        check_uri(&uri)?;
        if p.early != early
            || p.early_round != r.early_round
            || p.rejected_mask != r.rejected_mask
            || p.attempt != r.attempts
            || env.crypto().keccak256(&uri).to_bytes() != p.evidence_uri_hash
        {
            return Err(Error::BadPayload);
        }
        allowed(&r, p.outcome)?;
        if p.outcome == 1 && registry::exclusive(&env, &m)?.is_some_and(|g| g.final_yes.is_some()) {
            return Err(Error::GroupYesTaken);
        }
        let hash = digest(&env, symbol_short!("reviewed"), (&p).to_xdr(&env));
        verify(
            &env,
            &hash,
            &signatures,
            &s.cfg.committee,
            &s.revoked_members,
            s.cfg.threshold,
            Error::NotCommitteeMember,
        )?;
        if early {
            lifecycle::record_halt(&env, &m, &mut r)?;
        }
        propose(
            &env,
            &mut r,
            p.outcome,
            Path::Reviewed,
            p.evidence_hash,
            uri,
        );
        save(&env, &r);
        Ok(())
    }
}

pub(crate) fn accept_report(env: Env, report: Report, signatures: Vec<Signature>) -> Res<()> {
    let mut r = load(&env, &report.market_id)?;
    if r.state != State::L1Pending {
        return Err(Error::WrongState);
    }
    let m = load_market(&env, &report.market_id)?;
    if !matches!(m.listing.feed, Feed::Source(_)) {
        return Err(Error::NoFeed);
    }
    let s = trust(&env, r.trust_set_id)?;
    if report.trust_set_id != r.trust_set_id
        || report.spec_hash != m.spec_hash
        || !matches!(report.outcome, 1 | 2)
        || report.observed_at < r.l1_observable_from
        || report.observed_at > env.ledger().timestamp()
    {
        return Err(Error::BadReport);
    }
    if !s.cfg.workflow_ids.contains(&report.workflow_id)
        || s.revoked_workflows.contains(&report.workflow_id)
    {
        return Err(Error::WrongWorkflow);
    }
    if s.cfg.production || !cfg(&env).sim_mode {
        return Err(Error::SimModeOff);
    }
    // Independent simulation authorization. The mock verifies no DON signature.
    let payload = (&report).to_xdr(&env);
    let hash = digest(&env, symbol_short!("report"), payload.clone());
    verify(
        &env,
        &hash,
        &signatures,
        &s.cfg.reporters,
        &s.revoked_reporters,
        s.cfg.report_threshold,
        Error::NotReporter,
    )?;
    r.value_hash = report.value_hash.clone();
    propose(
        &env,
        &mut r,
        report.outcome,
        Path::L1,
        env.crypto().keccak256(&payload).to_bytes(),
        Bytes::new(&env),
    );
    save(&env, &r);
    ProposedL1 {
        market_id: report.market_id,
        workflow_id: report.workflow_id,
        outcome: report.outcome,
        observed_at: report.observed_at,
        value_hash: report.value_hash,
    }
    .publish(&env);
    Ok(())
}
