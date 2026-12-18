//! Each fixed bond and liveness has its own Tholos instance. The SAC stays in Venue.
//! Tholos escrows a non-transferable, six-decimal receipt for every bonded
//! atom. A majority, uncontested expiry or stalled reclaim releases receipts.
//! The adapter retires them before paying, burning or holding the real SAC.
use super::*;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contractclient, vec, ContractExecutable, Executable, IntoVal, Symbol, Vec,
};

#[contracttype]
#[derive(Clone)]
pub(crate) struct Route {
    bond: u64,
    resolvers: Vec<Address>,
    liveness: u64,
    stall: u64,
    upstream: Address,
    receipt: Address,
}
#[contracttype]
#[derive(Clone)]
pub(crate) struct Case {
    aid: BytesN<32>,
    disputed_at: Option<u64>,
    challenger: Option<Address>,
    route: Route,
    id: u64,
}

#[contracttype]
#[derive(Clone, PartialEq)]
enum Status {
    Pending,
    Disputed,
    Resolved,
}

/// Wire format from drydocs/tholos 4ec0cdf4 (v0.3.0).
#[contracttype]
#[derive(Clone)]
struct Assertion {
    asserter: Address,
    final_outcome: Option<bool>,
    outcome: bool,
    bond: i128,
    opened_at: u64,
    status: Status,
    disputer: Option<Address>,
    votes_for_outcome: u32,
    votes_against_outcome: u32,
    voted: Vec<Address>,
    resolvers: Vec<Address>,
    finalizer: Option<Address>,
}

#[allow(dead_code)]
#[contractclient(name = "TholosClient")]
trait Tholos {
    fn initialize(
        e: Env,
        token: Address,
        bond_amount: i128,
        challenge_window_secs: u64,
        resolvers: Vec<Address>,
        finalize_reward_bps: u32,
    );
    fn set_stall_timeout(e: Env, secs: u64);
    fn reclaim_stalled_dispute(e: Env, caller: Address, id: u64);
    fn assert_outcome(e: Env, asserter: Address, outcome: bool) -> u64;
    fn dispute(e: Env, disputer: Address, id: u64);
    fn finalize(e: Env, caller: Address, id: u64) -> bool;
    fn get_assertion_state(e: Env, id: u64) -> Assertion;
}

#[contractevent]
pub struct WindowAdded {
    #[topic]
    pub liveness_secs: u64,
    pub upstream: Address,
    pub receipt: Address,
}
#[contractevent]
pub struct TholosBound {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub upstream: Address,
    pub id: u64,
}

pub(super) fn window(e: &Env, secs: u64) -> Result<Option<Route>, Error> {
    renew_instance(e);
    let s = e.storage().instance();
    if !s.has(&symbol_short!("enabled")) {
        return Ok(None);
    }
    s.get(&(symbol_short!("window"), secs))
        .map(Some)
        .ok_or(Error::NoWindow)
}

pub(super) fn case(e: &Env, aid: &BytesN<32>) -> Option<Case> {
    let key = (symbol_short!("tholos"), aid);
    let p = e.storage().persistent();
    let c = p.get(&key)?;
    let ttl = renew_instance(e);
    p.extend_ttl(&key, ttl / 2, ttl);
    Some(c)
}

type Binding = (BytesN<32>, BytesN<32>, u64, BytesN<32>);

pub(super) fn route(e: &Env, secs: u64, bond: u64) -> Result<Option<Route>, Error> {
    if window(e, secs)?.is_none() {
        return Ok(None);
    }
    e.storage()
        .instance()
        .get(&(symbol_short!("fixed"), secs, bond))
        .map(Some)
        .ok_or(Error::BadArgument)
}

pub(super) fn open(
    e: &Env,
    aid: &BytesN<32>,
    route: &Route,
    a: &AssertionView,
    attempt: u64,
) -> Result<(), Error> {
    let client = TholosClient::new(e, &route.upstream);
    authorize_deposit(e, route, &a.asserter, a.bond);
    let id = client.assert_outcome(&a.asserter, &true);
    let point = client.get_assertion_state(&id);
    if point.status != Status::Pending
        || point.asserter != a.asserter
        || point.opened_at != e.ledger().timestamp()
        || !point.outcome
        || point.bond != i128::from(a.bond)
        || point.disputer.is_some()
    {
        return Err(Error::UpstreamMismatch);
    }
    let reverse = (symbol_short!("case"), &route.upstream, id);
    let key = (symbol_short!("tholos"), aid);
    let p = e.storage().persistent();
    if p.has(&reverse) || p.has(&key) {
        return Err(Error::Duplicate);
    }
    p.set(&reverse, &(aid, &a.market_id, attempt, &a.claim_hash));
    p.set(
        &key,
        &Case {
            aid: aid.clone(),
            route: route.clone(),
            id,
            disputed_at: None,
            challenger: None,
        },
    );
    let ttl = renew_instance(e);
    p.extend_ttl(&key, ttl / 2, ttl);
    p.extend_ttl(&reverse, ttl / 2, ttl);
    TholosBound {
        assertion_id: aid.clone(),
        upstream: route.upstream.clone(),
        id,
    }
    .publish(e);
    Ok(())
}

pub(super) fn challenge(e: &Env, mut c: Case, disputer: &Address, bond: u64) {
    authorize_deposit(e, &c.route, disputer, bond);
    TholosClient::new(e, &c.route.upstream).dispute(disputer, &c.id);
    c.disputed_at = Some(e.ledger().timestamp());
    c.challenger = Some(disputer.clone());
    e.storage()
        .persistent()
        .set(&(symbol_short!("tholos"), &c.aid), &c);
}

// The receipt can be created only in this exact nested transfer after
// Venue verified the SAC balance delta. The permit cannot survive the call.
fn authorize_deposit(e: &Env, route: &Route, owner: &Address, bond: u64) {
    e.authorize_as_current_contract(vec![
        e,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: route.receipt.clone(),
                fn_name: symbol_short!("transfer"),
                args: (owner, &route.upstream, i128::from(bond)).into_val(e),
            },
            sub_invocations: Vec::new(e),
        }),
    ]);
}

// A stalled dispute returns each depositor's own bond and leaves the
// assertion disputed. It never counts as a vote for either side.
fn refund(e: &Env, aid: &BytesN<32>, a: &AssertionView, first: bool) -> Result<bool, Error> {
    let p = e.storage().persistent();
    let key = (symbol_short!("refund"), aid);
    let old: u32 = p.get(&key).unwrap_or(0);
    if !first && old == 0 {
        return Ok(false);
    }
    let cfg = config(e);
    let token = TokenClient::new(e, &cfg.token);
    let mut pending = if first { 3 } else { old };
    let due = units(&cfg, a.bond.into())?;
    for (bit, to) in [
        (1, &a.asserter),
        (2, a.disputer.as_ref().ok_or(Error::NotDisputable)?),
    ] {
        if pending & bit != 0
            && matches!(
                token.try_transfer(&e.current_contract_address(), to, &due),
                Ok(Ok(()))
            )
        {
            pending &= !bit;
        }
    }
    p.set(&key, &pending);
    let ttl = renew_instance(e);
    p.extend_ttl(&key, ttl / 2, ttl);
    Ok(pending != old)
}

pub(super) fn settle(e: &Env, c: &Case, a: &mut AssertionView) -> Result<bool, Error> {
    let Some((aid, market, attempt, claim)) =
        Venue::tholos_binding(e.clone(), c.route.upstream.clone(), c.id)
    else {
        return Ok(false);
    };
    if aid != c.aid
        || market != a.market_id
        || claim != a.claim_hash
        || a.bond != c.route.bond
        || e.crypto()
            .keccak256(&(&market, &a.asserter, attempt).to_xdr(e))
            .to_bytes()
            != aid
    {
        return Ok(false);
    }
    if e.storage()
        .persistent()
        .has(&(symbol_short!("refund"), &aid))
    {
        return Ok(false);
    }
    let client = TholosClient::new(e, &c.route.upstream);
    let Ok(Ok(mut s)) = client.try_get_assertion_state(&c.id) else {
        return Ok(false);
    };
    if s.status == Status::Pending && a.disputer.is_none() {
        if !matches!(
            client.try_finalize(&e.current_contract_address(), &c.id),
            Ok(Ok(true))
        ) {
            return Ok(false);
        }
        s = client.get_assertion_state(&c.id);
    } else if s.status == Status::Disputed {
        let Some(at) = c.disputed_at else {
            return Ok(false);
        };
        if e.ledger().timestamp().saturating_sub(at) < c.route.stall
            || !matches!(
                client.try_reclaim_stalled_dispute(&e.current_contract_address(), &c.id),
                Ok(Ok(()))
            )
        {
            return Ok(false);
        }
        s = client.get_assertion_state(&c.id);
    }
    if s.status != Status::Resolved
        || s.asserter != a.asserter
        || s.disputer != c.challenger
        || s.disputer.is_some() != a.disputer.is_some()
        || !s.outcome
        || s.bond != i128::from(a.bond)
        || s.opened_at.checked_add(c.route.liveness) != Some(a.expires_at)
    {
        return Ok(false);
    }
    let receipt = VenueClient::new(e, &c.route.receipt);
    let Some(verdict) = s.final_outcome else {
        if let Some(ref disputer) = c.challenger {
            receipt.retire_receipt(&a.asserter, &s.bond);
            receipt.retire_receipt(disputer, &s.bond);
            refund(e, &aid, a, true)?;
        }
        return Ok(false);
    };
    if a.disputer.is_some() {
        let votes = if verdict {
            s.votes_for_outcome
        } else {
            s.votes_against_outcome
        };
        if s.resolvers != c.route.resolvers
            || votes <= s.resolvers.len() / 2
            || s.finalizer.is_some()
        {
            return Ok(false);
        }
    } else if !verdict || s.finalizer.is_none() || e.ledger().timestamp() < a.expires_at {
        return Ok(false);
    }
    a.truthful = verdict;
    a.resolved = true;
    let amount = s
        .bond
        .checked_mul(if a.disputer.is_some() { 2 } else { 1 })
        .ok_or(Error::Overflow)?;
    // Votes and receipts refer to the challenger. A treasury-funded
    // watchdog can never redirect the underlying SAC to its own wallet.
    let owner = if verdict {
        &a.asserter
    } else {
        c.challenger.as_ref().ok_or(Error::NotDisputable)?
    };
    receipt.retire_receipt(owner, &amount);
    Ok(true)
}

// Only Tholos can call transfer, and only the parent venue can authorize
// one exact inbound deposit. A released receipt cannot fund a second claim.
fn receipt(e: &Env) -> Result<(Address, Address), Error> {
    renew_instance(e);
    e.storage()
        .instance()
        .get(&symbol_short!("receipt"))
        .ok_or(Error::WrongInstance)
}

fn credit(e: &Env, who: &Address) -> i128 {
    let key = (symbol_short!("credit"), who);
    let p = e.storage().persistent();
    if let Some(n) = p.get(&key) {
        let ttl = renew_instance(e);
        p.extend_ttl(&key, ttl / 2, ttl);
        n
    } else {
        0
    }
}
fn change(e: &Env, who: &Address, delta: i128) -> Result<(), Error> {
    let next = credit(e, who)
        .checked_add(delta)
        .filter(|n| *n >= 0)
        .ok_or(Error::InvalidReceipt)?;
    let key = (symbol_short!("credit"), who);
    let p = e.storage().persistent();
    p.set(&key, &next);
    let ttl = renew_instance(e);
    p.extend_ttl(&key, ttl / 2, ttl);
    Ok(())
}
#[contractimpl]
impl Venue {
    /// One-time registration for each distinct challenge duration. Upstream
    /// administers no SAC and has no authority to transfer from an Eros wallet.
    pub fn add_tholos_window(
        env: Env,
        wasm_hash: BytesN<32>,
        liveness_secs: u64,
        resolvers: Vec<Address>,
    ) -> Result<Address, Error> {
        let bond = config(&env).minimum_bond;
        Self::add_tholos_route(env, wasm_hash, liveness_secs, bond, resolvers, 86_400)
    }

    /// Each (window, bond) has a separate immutable instance. The first
    /// registration for a window is the primary route for oracle listings.
    pub fn add_tholos_route(
        env: Env,
        wasm_hash: BytesN<32>,
        liveness_secs: u64,
        bond: u64,
        resolvers: Vec<Address>,
        stall_secs: u64,
    ) -> Result<Address, Error> {
        let c = config(&env);
        c.arbiter.require_auth();
        if env.ledger().network_id()
            != env
                .crypto()
                .sha256(&Bytes::from_slice(
                    &env,
                    b"Test SDF Network ; September 2015",
                ))
                .to_bytes()
        {
            return Err(Error::WrongNetwork);
        }
        // drydocs/tholos 4ec0cdf4fb6c1cd0da15e2a175e346e0b061cdab, locked release build.
        if wasm_hash.to_array()
            != [
                57, 139, 32, 84, 219, 57, 60, 116, 154, 119, 106, 219, 110, 130, 166, 213, 164,
                181, 115, 238, 190, 209, 135, 216, 235, 162, 73, 48, 67, 252, 183, 24,
            ]
            || bond < c.minimum_bond
            || bond == 0
            || !(1..=604800).contains(&stall_secs)
        {
            return Err(Error::BadArgument);
        }
        let key = (symbol_short!("fixed"), liveness_secs, bond);
        let primary = (symbol_short!("window"), liveness_secs);
        let s = env.storage().instance();
        if s.has(&key) {
            return Err(Error::Duplicate);
        }
        // Tholos allows dispute through opened_at + window (inclusive).
        let window = liveness_secs
            .checked_sub(1)
            .filter(|n| *n > 0 && *n <= 604800)
            .ok_or(Error::BadArgument)?;
        let root = env.current_contract_address();
        let Some(Executable::Wasm(own)) = root.executable() else {
            return Err(Error::WrongInstance);
        };
        let deployer = |kind: bool| {
            env.deployer().with_current_contract(
                env.crypto()
                    .sha256(&(symbol_short!("tholos"), liveness_secs, bond, kind).to_xdr(&env))
                    .to_bytes(),
            )
        };
        let instance = deployer(true);
        // The constructor runs under a create-contract host frame, so its
        // admin check requires an explicit, narrowly scoped authorization.
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: instance.deployed_address(),
                    fn_name: Symbol::new(&env, "__constructor"),
                    args: (&root,).into_val(&env),
                },
                sub_invocations: Vec::new(&env),
            }),
        ]);
        let upstream = instance.deploy_contract(ContractExecutable::Wasm(wasm_hash), (&root,));
        let receipt = deployer(false)
            .deploy_contract(ContractExecutable::Wasm(own), (&root, &c.token, 0u64, 0u32));
        VenueClient::new(&env, &receipt).init_receipt(&upstream);
        let client = TholosClient::new(&env, &upstream);
        client.initialize(&receipt, &i128::from(bond), &window, &resolvers, &0);
        client.set_stall_timeout(&stall_secs);
        let route = Route {
            upstream: upstream.clone(),
            receipt: receipt.clone(),
            bond,
            liveness: liveness_secs,
            resolvers,
            stall: stall_secs,
        };
        s.set(&key, &route);
        if !s.has(&primary) {
            s.set(&primary, &route);
        }
        s.set(&symbol_short!("enabled"), &true);
        WindowAdded {
            liveness_secs,
            upstream: upstream.clone(),
            receipt,
        }
        .publish(&env);
        Ok(upstream)
    }

    pub fn bond_terms(env: Env, liveness_secs: u64) -> Result<(u64, Option<Address>), Error> {
        match window(&env, liveness_secs)? {
            Some(r) => Ok((r.bond, Some(r.upstream))),
            None => Ok((config(&env).minimum_bond, None)),
        }
    }

    pub fn tholos_binding(
        env: Env,
        upstream: Address,
        id: u64,
    ) -> Option<(BytesN<32>, BytesN<32>, u64, BytesN<32>)> {
        let key = (symbol_short!("case"), upstream, id);
        let p = env.storage().persistent();
        let value: Binding = p.get(&key)?;
        let ttl = renew_instance(&env);
        p.extend_ttl(&key, ttl / 2, ttl);
        Some(value)
    }

    pub fn retry_refund(env: Env, assertion_id: BytesN<32>) -> Result<bool, Error> {
        let a = read(&env, &assertion_id)?;
        refund(&env, &assertion_id, &a, false)
    }

    pub fn assertion_refunded(env: Env, assertion_id: BytesN<32>) -> bool {
        let p = env.storage().persistent();
        let ttl = renew_instance(&env);
        let key = (symbol_short!("refund"), assertion_id);
        let Some(pending) = p.get::<_, u32>(&key) else {
            return false;
        };
        p.extend_ttl(&key, ttl / 2, ttl);
        pending & 1 == 0
    }

    pub fn tholos_for(env: Env, liveness_secs: u64) -> Result<Option<Address>, Error> {
        Ok(window(&env, liveness_secs)?.map(|r| r.upstream))
    }
    pub fn tholos_case(env: Env, assertion_id: BytesN<32>) -> Option<(Address, u64)> {
        case(&env, &assertion_id).map(|c| (c.route.upstream, c.id))
    }

    pub fn init_receipt(env: Env, upstream: Address) -> Result<(), Error> {
        let c = config(&env);
        c.arbiter.require_auth();
        let s = env.storage().instance();
        if s.has(&symbol_short!("started"))
            || s.has(&symbol_short!("enabled"))
            || c.arbiter.executable() != env.current_contract_address().executable()
        {
            return Err(Error::WrongInstance);
        }
        s.set(&symbol_short!("receipt"), &(c.arbiter, upstream));
        Ok(())
    }

    pub fn retire_receipt(env: Env, owner: Address, amount: i128) -> Result<(), Error> {
        let (issuer, upstream) = receipt(&env)?;
        issuer.require_auth();
        if owner == upstream || amount <= 0 {
            return Err(Error::InvalidReceipt);
        }
        change(&env, &owner, amount.checked_neg().ok_or(Error::Overflow)?)
    }

    pub fn balance(env: Env, id: Address) -> Result<i128, Error> {
        receipt(&env)?;
        Ok(credit(&env, &id))
    }

    pub fn transfer(env: Env, from: Address, to: Address, amount: i128) -> Result<(), Error> {
        let (issuer, upstream) = receipt(&env)?;
        upstream.require_auth();
        if from == to || amount <= 0 {
            return Err(Error::InvalidReceipt);
        }
        if from == upstream {
            change(&env, &from, amount.checked_neg().ok_or(Error::Overflow)?)?;
        } else {
            if to != upstream {
                return Err(Error::InvalidReceipt);
            }
            issuer.require_auth();
        }
        change(&env, &to, amount)
    }
}
