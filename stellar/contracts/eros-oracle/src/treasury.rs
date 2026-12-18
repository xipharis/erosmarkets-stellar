//! Three distinct ledgers backed by the oracle's token balance. A team's
//! outstanding bond is external to the treasury until the venue returns it.
//! Unsolicited transfers and gains remain surplus until skim.
use crate::*;
use eros_interfaces::AssertionVenueClient;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contractevent, contractimpl, symbol_short,
    token::TokenClient,
    vec, Address, BytesN, Env, IntoVal, Vec,
};

#[contractevent]
pub struct Deposited {
    #[topic]
    pub ledger: Ledger,
    #[topic]
    pub from: Address,
    pub amount: u64,
}
#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub ledger: Ledger,
    #[topic]
    pub to: Address,
    pub amount: u64,
}
#[contractevent]
pub struct LimitsSet {
    pub max_per_market: u64,
    pub max_open_disputes: u32,
}
#[contractevent]
pub struct Skimmed {
    pub amount: u64,
}
#[contractevent]
pub struct BondBooked {
    #[topic]
    pub market_id: BytesN<32>,
    pub attempt: u32,
    pub amount: u64,
    /// 0 returned, 1 lost, 2 stuck at void, 3 winner payment held.
    pub how: u32,
}
#[contractevent]
pub struct ListingReleased {
    #[topic]
    pub market_id: BytesN<32>,
    pub amount: u64,
}
#[contractevent]
pub struct RewardPaid {
    #[topic]
    pub market_id: BytesN<32>,
    pub proposer: Address,
    pub amount: u64,
    pub owed: bool,
}
#[contractevent]
pub struct OwedClaimed {
    #[topic]
    pub proposer: Address,
    pub amount: u64,
}
#[contractevent]
pub struct DisputeFunded {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub assertion_id: BytesN<32>,
    pub bond: u64,
}
#[contractevent]
pub struct DisputeClosed {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub bond: u64,
}
#[contractevent]
pub struct BondRecovered {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub credited: u64,
}

fn units(c: &Config, atoms: u64) -> Res<i128> {
    i128::from(atoms)
        .checked_mul(c.scale)
        .ok_or(Error::Overflow)
}
fn treasury(e: &Env) -> Treasury {
    get(e, &Key::Treasury).unwrap()
}
fn commitment(e: &Env, mid: &Id) -> Res<Commitment> {
    get(e, &Key::Commitment(mid.clone())).ok_or(Error::UnknownMarket)
}

impl Treasury {
    fn ledger(&mut self, ledger: Ledger) -> &mut u64 {
        match ledger {
            Ledger::Assertion => &mut self.assertion,
            Ledger::Watchdog => &mut self.watchdog,
            Ledger::Reward => &mut self.reward,
        }
    }
}

/// The venue may only pull the exact bond, in token units, into its own escrow
/// during the next call. Direct calls (including the venue's payer auth) already
/// carry the invoker's authorization.
fn authorize_bond(
    e: &Env,
    venue: &Address,
    bond: u64,
    upstream: Option<ContractContext>,
) -> Res<()> {
    let c = cfg(e);
    let args = (e.current_contract_address(), venue, units(&c, bond)?).into_val(e);
    let context = ContractContext {
        contract: c.token,
        fn_name: symbol_short!("transfer"),
        args,
    };
    let entry = InvokerContractAuthEntry::Contract(SubContractInvocation {
        context,
        sub_invocations: Vec::new(e),
    });
    let mut entries = vec![e, entry];
    // Tholos requires the original party, including when that party is
    // Oracle. Authorize only this assertion or this specific challenge.
    if let Some(context) = upstream {
        entries.push_back(InvokerContractAuthEntry::Contract(SubContractInvocation {
            context,
            sub_invocations: Vec::new(e),
        }));
    }
    e.authorize_as_current_contract(entries);
    Ok(())
}

pub(crate) fn commit(e: &Env, mid: &Id, cap: u64) -> Res<()> {
    let mut t = treasury(e);
    t.total_committed = add(t.total_committed, cap)?;
    if t.assertion < t.total_committed {
        return Err(Error::BelowCommitments);
    }
    put(e, &Key::Treasury, &t);
    put(
        e,
        &Key::Commitment(mid.clone()),
        &Commitment {
            amount: cap,
            outstanding: 0,
            funded_total: 0,
            released: false,
        },
    );
    Ok(())
}

pub(crate) fn fund(
    e: &Env,
    mid: &Id,
    venue: &Address,
    bond: u64,
    upstream: Option<Address>,
) -> Res<()> {
    let mut t = treasury(e);
    let mut c = commitment(e, mid)?;
    if c.released || c.outstanding != 0 {
        return Err(Error::WrongState);
    }
    t.assertion = t.assertion.checked_sub(bond).ok_or(Error::TreasuryShort)?;
    c.funded_total = add(c.funded_total, bond)?;
    if c.funded_total > t.max_per_market {
        return Err(Error::PerMarketCapExceeded);
    }
    c.outstanding = bond;
    t.total_outstanding = add(t.total_outstanding, bond)?;
    put(e, &Key::Treasury, &t);
    put(e, &Key::Commitment(mid.clone()), &c);
    let upstream = upstream.map(|contract| ContractContext {
        contract,
        fn_name: soroban_sdk::Symbol::new(e, "assert_outcome"),
        args: (e.current_contract_address(), true).into_val(e),
    });
    authorize_bond(e, venue, bond, upstream)
}

pub(crate) fn book(e: &Env, r: &Resolution, venue: &Address, how: u32) -> Res<()> {
    if r.path == Path::Permissionless {
        return Ok(());
    }
    let mut t = treasury(e);
    let mut c = commitment(e, &r.market_id)?;
    let amount = core::mem::take(&mut c.outstanding);
    if amount == 0 {
        return Ok(());
    }
    t.total_outstanding = t
        .total_outstanding
        .checked_sub(amount)
        .ok_or(Error::Overflow)?;
    if how == 0 {
        t.assertion = add(t.assertion, amount)?;
    } else if how == 3 {
        // The venue still has custody. Never book a receivable as spendable cash.
        let aid = r.assertion_id.clone().ok_or(Error::NoLiveAssertion)?;
        put(e, &Key::Held(venue.clone(), aid), &amount);
    }
    put(e, &Key::Treasury, &t);
    put(e, &Key::Commitment(r.market_id.clone()), &c);
    BondBooked {
        market_id: r.market_id.clone(),
        attempt: r.attempts.checked_sub(1).ok_or(Error::WrongState)?,
        amount,
        how,
    }
    .publish(e);
    Ok(())
}

pub(crate) fn release(e: &Env, mid: &Id) -> Res<()> {
    let mut t = treasury(e);
    let mut c = commitment(e, mid)?;
    if c.released {
        return Ok(());
    }
    let amount = core::mem::take(&mut c.amount);
    c.released = true;
    t.total_committed = t
        .total_committed
        .checked_sub(amount)
        .ok_or(Error::Overflow)?;
    put(e, &Key::Treasury, &t);
    put(e, &Key::Commitment(mid.clone()), &c);
    ListingReleased {
        market_id: mid.clone(),
        amount,
    }
    .publish(e);
    Ok(())
}

pub(crate) fn reward(e: &Env, r: &Resolution) -> Res<()> {
    let amount = r.reward_atoms;
    if amount == 0 {
        return Ok(());
    }
    let proposer = r.proposer.clone().ok_or(Error::WrongState)?;
    let c = cfg(e);
    let mut t = treasury(e);
    let paid = t.reward >= amount
        && matches!(
            TokenClient::new(e, &c.token).try_transfer(
                &e.current_contract_address(),
                &proposer,
                &units(&c, amount)?
            ),
            Ok(Ok(()))
        );
    if paid {
        t.reward = t
            .reward
            .checked_sub(amount)
            .ok_or(Error::InsufficientLedger)?;
        put(e, &Key::Treasury, &t);
    } else {
        let k = Key::Owed(proposer.clone());
        put(e, &k, &add(get(e, &k).unwrap_or(0), amount)?);
    }
    RewardPaid {
        market_id: r.market_id.clone(),
        proposer,
        amount,
        owed: !paid,
    }
    .publish(e);
    Ok(())
}

#[contractimpl]
impl Oracle {
    pub fn treasury(env: Env) -> Treasury {
        treasury(&env)
    }
    pub fn commitment(env: Env, market_id: BytesN<32>) -> Result<Commitment, Error> {
        commitment(&env, &market_id)
    }
    pub fn deposit(env: Env, from: Address, ledger: Ledger, amount: u64) -> Result<(), Error> {
        from.require_auth();
        let c = cfg(&env);
        let here = env.current_contract_address();
        if here == from || amount == 0 {
            return Err(Error::BadArgument);
        }
        let token = TokenClient::new(&env, &c.token);
        let before = token.balance(&here);
        let value = units(&c, amount)?;
        token.transfer(&from, &here, &value);
        if token.balance(&here).checked_sub(before) != Some(value) {
            return Err(Error::InexactTransfer);
        }
        let mut t = treasury(&env);
        let dst = t.ledger(ledger);
        *dst = add(*dst, amount)?;
        put(&env, &Key::Treasury, &t);
        Deposited {
            ledger,
            from,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn withdraw(env: Env, ledger: Ledger, to: Address, amount: u64) -> Result<(), Error> {
        let c = governed(&env);
        let mut t = treasury(&env);
        let src = t.ledger(ledger);
        *src = src.checked_sub(amount).ok_or(Error::InsufficientLedger)?;
        if ledger == Ledger::Assertion && t.assertion < t.total_committed {
            return Err(Error::BelowCommitments);
        }
        put(&env, &Key::Treasury, &t);
        TokenClient::new(&env, &c.token).transfer(
            &env.current_contract_address(),
            &to,
            &units(&c, amount)?,
        );
        Withdrawn { ledger, to, amount }.publish(&env);
        Ok(())
    }

    pub fn set_limits(env: Env, max_per_market: u64, max_open_disputes: u32) {
        governed(&env);
        let mut t = treasury(&env);
        t.max_per_market = max_per_market;
        t.max_open_disputes = max_open_disputes;
        put(&env, &Key::Treasury, &t);
        LimitsSet {
            max_per_market,
            max_open_disputes,
        }
        .publish(&env);
    }

    pub fn skim(env: Env) -> Result<u64, Error> {
        let c = cfg(&env);
        let mut t = treasury(&env);
        let mut held = add(t.total_outstanding, t.open_dispute_bonds)?;
        for n in [t.assertion, t.watchdog, t.reward] {
            held = add(held, n)?;
        }
        let balance = TokenClient::new(&env, &c.token).balance(&env.current_contract_address());
        let whole = balance.checked_div(c.scale).ok_or(Error::BadDecimals)?;
        let amount = u64::try_from(whole)
            .map_err(|_| Error::Overflow)?
            .saturating_sub(held);
        if amount != 0 {
            t.watchdog = add(t.watchdog, amount)?;
            put(&env, &Key::Treasury, &t);
            Skimmed { amount }.publish(&env);
        }
        Ok(amount)
    }

    pub fn owed(env: Env, proposer: Address) -> u64 {
        get(&env, &Key::Owed(proposer)).unwrap_or(0)
    }
    pub fn claim_owed(env: Env, proposer: Address) -> Result<u64, Error> {
        proposer.require_auth();
        let key = Key::Owed(proposer.clone());
        let amount = get(&env, &key).unwrap_or(0u64);
        if amount == 0 {
            return Ok(0);
        }
        let mut t = treasury(&env);
        t.reward = t
            .reward
            .checked_sub(amount)
            .ok_or(Error::InsufficientLedger)?;
        put(&env, &Key::Treasury, &t);
        put(&env, &key, &0u64);
        let c = cfg(&env);
        TokenClient::new(&env, &c.token).transfer(
            &env.current_contract_address(),
            &proposer,
            &units(&c, amount)?,
        );
        OwedClaimed { proposer, amount }.publish(&env);
        Ok(amount)
    }

    pub fn dispute_via_venue(env: Env, market_id: BytesN<32>) -> Result<(), Error> {
        let r = load(&env, &market_id)?;
        let assertion_id = r.assertion_id.ok_or(Error::NoLiveAssertion)?;
        let s = trust(&env, r.trust_set_id)?;
        if s.watchdog_revoked {
            return Err(Error::Unauthorized);
        }
        s.cfg.watchdog.require_auth();
        let venue = s.cfg.venue;
        let client = AssertionVenueClient::new(&env, &venue);
        let a = client.status_of(&assertion_id);
        if a.market_id != market_id
            || a.bond != r.bond
            || a.settled
            || a.disputer.is_some()
            || env.ledger().timestamp() >= a.expires_at
        {
            return Err(Error::NoLiveAssertion);
        }
        let mut t = treasury(&env);
        if t.open_disputes >= t.max_open_disputes {
            return Err(Error::TooManyOpenDisputes);
        }
        t.watchdog = t
            .watchdog
            .checked_sub(a.bond)
            .ok_or(Error::InsufficientLedger)?;
        t.open_disputes = inc(t.open_disputes)?;
        t.open_dispute_bonds = add(t.open_dispute_bonds, a.bond)?;
        put(&env, &Key::Treasury, &t);
        put(
            &env,
            &Key::Dispute(venue.clone(), assertion_id.clone()),
            &Dispute {
                market_id: market_id.clone(),
                bond: a.bond,
                closed: false,
            },
        );
        let payer = env.current_contract_address();
        let case = client.tholos_case(&assertion_id);
        if case.is_some() && a.asserter == payer {
            // Tholos forbids self-disputes. Authenticate the watchdog as
            // challenger and limit the treasury authorization to the SAC.
            authorize_bond(&env, &venue, a.bond, None)?;
            client.dispute_funded(&assertion_id, &payer, &s.cfg.watchdog);
        } else {
            let upstream = case.map(|(contract, id)| ContractContext {
                contract,
                fn_name: symbol_short!("dispute"),
                args: (&payer, id).into_val(&env),
            });
            authorize_bond(&env, &venue, a.bond, upstream)?;
            client.dispute(&assertion_id, &payer);
        }
        DisputeFunded {
            market_id,
            assertion_id,
            bond: a.bond,
        }
        .publish(&env);
        Ok(())
    }

    pub fn close_dispute(
        env: Env,
        market_id: BytesN<32>,
        assertion_id: BytesN<32>,
    ) -> Result<bool, Error> {
        let r = load(&env, &market_id)?;
        let venue = trust(&env, r.trust_set_id)?.cfg.venue;
        let key = Key::Dispute(venue.clone(), assertion_id.clone());
        let Some(mut d) = get::<Dispute>(&env, &key) else {
            return Ok(false);
        };
        if d.market_id != market_id {
            return Err(Error::BadArgument);
        }
        if d.closed {
            return Ok(false);
        }
        let timed_out = r.state == State::Final && r.final_reason == assertions::VOID_DEADLINE;
        if !timed_out
            && !AssertionVenueClient::new(&env, &venue)
                .status_of(&assertion_id)
                .settled
        {
            return Ok(false);
        }
        let mut t = treasury(&env);
        t.open_disputes = t.open_disputes.checked_sub(1).ok_or(Error::Overflow)?;
        t.open_dispute_bonds = t
            .open_dispute_bonds
            .checked_sub(d.bond)
            .ok_or(Error::Overflow)?;
        d.closed = true;
        put(&env, &key, &d);
        put(&env, &Key::Treasury, &t);
        DisputeClosed {
            assertion_id,
            bond: d.bond,
        }
        .publish(&env);
        Ok(true)
    }

    /// Anyone may retry a venue payment to this contract. A held principal
    /// booked at finalization returns to ASSERTION. Other gains await skim.
    pub fn recover_payout(
        env: Env,
        market_id: BytesN<32>,
        assertion_id: BytesN<32>,
    ) -> Result<bool, Error> {
        let r = load(&env, &market_id)?;
        let venue = trust(&env, r.trust_set_id)?.cfg.venue;
        let client = AssertionVenueClient::new(&env, &venue);
        let a = client.status_of(&assertion_id);
        if a.market_id != market_id {
            return Err(Error::BadArgument);
        }
        if !a.settled || a.unpaid == 0 {
            return Ok(false);
        }
        let winner = if a.truthful {
            Some(a.asserter)
        } else {
            a.disputer
        };
        if winner != Some(env.current_contract_address()) {
            return Err(Error::Unauthorized);
        }
        client.claim_unpaid(&assertion_id);
        let key = Key::Held(venue, assertion_id.clone());
        let credited = get(&env, &key).unwrap_or(0u64);
        if credited != 0 {
            let mut t = treasury(&env);
            t.assertion = add(t.assertion, credited)?;
            put(&env, &Key::Treasury, &t);
            put(&env, &key, &0u64);
        }
        BondRecovered {
            assertion_id,
            credited,
        }
        .publish(&env);
        Ok(true)
    }

    #[cfg(feature = "testnet")]
    pub fn faucet(env: Env, to: Address, amount: u64) -> Result<(), Error> {
        let c = cfg(&env);
        if !c.sim_mode || !registry::is_testnet(&env) {
            return Err(Error::SimModeOff);
        }
        if amount > 100_000_000_000 {
            return Err(Error::AboveFaucetCap);
        }
        soroban_sdk::token::StellarAssetClient::new(&env, &c.token).mint(&to, &units(&c, amount)?);
        Ok(())
    }
}
