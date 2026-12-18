//! Optimistic assertion escrow. A dispute freezes liveness until the arbiter
//! answers. Settlement and collection are separate when a recipient is frozen.
#![no_std]

mod tholos;
use eros_interfaces::AssertionView;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, symbol_short,
    token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env,
};

#[contract]
pub struct Venue;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadArgument = 1,
    BadDecimals = 2,
    Overflow = 3,
    Duplicate = 4,
    UnknownAssertion = 5,
    NotDisputable = 6,
    NotResolvable = 7,
    NothingHeld = 8,
    InexactTransfer = 9,
    WrongInstance = 10,
    NoWindow = 11,
    UpstreamMismatch = 12,
    InvalidReceipt = 13,
    WrongNetwork = 14,
}

#[contracttype]
#[derive(Clone)]
struct Config {
    arbiter: Address,
    token: Address,
    minimum_bond: u64,
    burned_bond_bps: u32,
    scale: i128,
}

#[contractevent]
pub struct AssertionMade {
    #[topic]
    pub assertion_id: BytesN<32>,
    #[topic]
    pub market_id: BytesN<32>,
    pub asserter: Address,
    pub bond: u64,
    pub expires_at: u64,
    pub claim_hash: BytesN<32>,
}
#[contractevent]
pub struct AssertionDisputed {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub disputer: Address,
}
#[contractevent]
pub struct AssertionResolved {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub truthful: bool,
}
#[contractevent]
pub struct AssertionSettled {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub truthful: bool,
    pub paid: u128,
    pub burned: u128,
}
#[contractevent]
pub struct PayoutHeld {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub amount: u128,
}
#[contractevent]
pub struct UnpaidClaimed {
    #[topic]
    pub assertion_id: BytesN<32>,
    pub to: Address,
    pub amount: u128,
}

fn renew_instance(e: &Env) -> u32 {
    let ttl = e.storage().max_ttl().min(6_000_000);
    e.storage().instance().extend_ttl(ttl / 2, ttl);
    ttl
}

fn extend(e: &Env, id: &BytesN<32>) {
    let ttl = renew_instance(e);
    let p = e.storage().persistent();
    p.extend_ttl(id, ttl / 2, ttl);
    p.extend_ttl(&(symbol_short!("claim"), id), ttl / 2, ttl);
}

fn config(e: &Env) -> Config {
    if e.storage().instance().has(&symbol_short!("receipt")) {
        soroban_sdk::panic_with_error!(e, Error::WrongInstance);
    }
    renew_instance(e);
    e.storage()
        .instance()
        .get(&symbol_short!("config"))
        .unwrap()
}

fn read(e: &Env, id: &BytesN<32>) -> Result<AssertionView, Error> {
    let a = e
        .storage()
        .persistent()
        .get(id)
        .ok_or(Error::UnknownAssertion)?;
    extend(e, id);
    Ok(a)
}

fn units(c: &Config, atoms: u128) -> Result<i128, Error> {
    i128::try_from(atoms)
        .ok()
        .and_then(|n| n.checked_mul(c.scale))
        .ok_or(Error::Overflow)
}

fn pull(e: &Env, c: &Config, payer: &Address, bond: u64) -> Result<(), Error> {
    let escrow = e.current_contract_address();
    if payer == &escrow {
        return Err(Error::BadArgument);
    }
    payer.require_auth();
    let token = TokenClient::new(e, &c.token);
    let before = token.balance(&escrow);
    let amount = units(c, bond.into())?;
    token.transfer(payer, &escrow, &amount);
    if token.balance(&escrow).checked_sub(before) != Some(amount) {
        return Err(Error::InexactTransfer);
    }
    Ok(())
}

fn winner(a: &AssertionView) -> Result<&Address, Error> {
    if a.truthful {
        Ok(&a.asserter)
    } else {
        a.disputer.as_ref().ok_or(Error::NotResolvable)
    }
}

fn dispute_inner(
    env: Env,
    assertion_id: BytesN<32>,
    disputer: Address,
    watchdog: Option<Address>,
) -> Result<(), Error> {
    let mut a = read(&env, &assertion_id)?;
    if a.settled || a.disputer.is_some() || env.ledger().timestamp() >= a.expires_at {
        return Err(Error::NotDisputable);
    }
    let case = tholos::case(&env, &assertion_id);
    if watchdog.is_some()
        && (case.is_none() || disputer != a.asserter || disputer.executable().is_none())
    {
        return Err(Error::NotDisputable);
    }
    pull(&env, &config(&env), &disputer, a.bond)?;
    if let Some(case) = case {
        tholos::challenge(&env, case, watchdog.as_ref().unwrap_or(&disputer), a.bond);
    }
    a.disputer = Some(disputer.clone());
    env.storage().persistent().set(&assertion_id, &a);
    AssertionDisputed {
        assertion_id,
        disputer,
    }
    .publish(&env);
    Ok(())
}

#[contractimpl]
impl Venue {
    pub fn __constructor(
        env: Env,
        arbiter: Address,
        token: Address,
        minimum_bond: u64,
        burned_bond_bps: u32,
    ) -> Result<(), Error> {
        if burned_bond_bps > 10_000 {
            return Err(Error::BadArgument);
        }
        let decimals = TokenClient::new(&env, &token).decimals();
        let scale = 10i128
            .checked_pow(decimals.checked_sub(6).ok_or(Error::BadDecimals)?)
            .ok_or(Error::BadDecimals)?;
        let cfg = Config {
            arbiter,
            token,
            minimum_bond,
            burned_bond_bps,
            scale,
        };
        units(&cfg, minimum_bond.into())?;
        env.storage().instance().set(&symbol_short!("config"), &cfg);
        renew_instance(&env);
        Ok(())
    }

    pub fn minimum_bond(env: Env) -> u64 {
        config(&env).minimum_bond
    }
    pub fn bond_currency(env: Env) -> Address {
        config(&env).token
    }

    pub fn assert_outcome(
        env: Env,
        market_id: BytesN<32>,
        asserter: Address,
        nonce: u64,
        claim: Bytes,
        liveness_secs: u64,
        bond: u64,
    ) -> Result<BytesN<32>, Error> {
        let cfg = config(&env);
        if bond == 0 || bond < cfg.minimum_bond || liveness_secs == 0 || claim.len() > 32_768 {
            return Err(Error::BadArgument);
        }
        let id = env
            .crypto()
            .keccak256(&(&market_id, &asserter, nonce).to_xdr(&env))
            .to_bytes();
        let p = env.storage().persistent();
        if p.has(&id) {
            return Err(Error::Duplicate);
        }
        let expires_at = env
            .ledger()
            .timestamp()
            .checked_add(liveness_secs)
            .ok_or(Error::Overflow)?;
        // Check representability of a matched pot before accepting either bond.
        units(
            &cfg,
            u128::from(bond).checked_mul(2).ok_or(Error::Overflow)?,
        )?;
        let route = tholos::route(&env, liveness_secs, bond)?;
        pull(&env, &cfg, &asserter, bond)?;
        env.storage()
            .instance()
            .set(&symbol_short!("started"), &true);
        let claim_hash = env.crypto().keccak256(&claim).to_bytes();
        let status = AssertionView {
            market_id: market_id.clone(),
            asserter: asserter.clone(),
            disputer: None,
            bond,
            expires_at,
            resolved: false,
            settled: false,
            truthful: false,
            unpaid: 0,
            claim_hash: claim_hash.clone(),
        };
        // A full claim can exceed the transaction event budget. Keep the
        // preimage readable and index the fixed-size digest in the event.
        p.set(&(symbol_short!("claim"), &id), &claim);
        p.set(&id, &status);
        extend(&env, &id);
        if let Some(route) = route {
            tholos::open(&env, &id, &route, &status, nonce)?;
        }
        AssertionMade {
            assertion_id: id.clone(),
            market_id,
            asserter,
            bond,
            expires_at,
            claim_hash,
        }
        .publish(&env);
        Ok(id)
    }

    pub fn dispute(env: Env, assertion_id: BytesN<32>, disputer: Address) -> Result<(), Error> {
        dispute_inner(env, assertion_id, disputer, None)
    }

    /// The same treasury funded the assertion and the counterbond. Tholos
    /// authenticates the distinct watchdog. Only the payer can receive SAC.
    pub fn dispute_funded(
        env: Env,
        assertion_id: BytesN<32>,
        payer: Address,
        watchdog: Address,
    ) -> Result<(), Error> {
        dispute_inner(env, assertion_id, payer, Some(watchdog))
    }

    pub fn arbiter_resolve(
        env: Env,
        assertion_id: BytesN<32>,
        truthful: bool,
    ) -> Result<(), Error> {
        config(&env).arbiter.require_auth();
        let mut a = read(&env, &assertion_id)?;
        if a.disputer.is_none()
            || a.resolved
            || a.settled
            || tholos::case(&env, &assertion_id).is_some()
        {
            return Err(Error::NotResolvable);
        }
        a.resolved = true;
        a.truthful = truthful;
        env.storage().persistent().set(&assertion_id, &a);
        AssertionResolved {
            assertion_id,
            truthful,
        }
        .publish(&env);
        Ok(())
    }

    pub fn try_settle(env: Env, assertion_id: BytesN<32>) -> Result<bool, Error> {
        let mut a = read(&env, &assertion_id)?;
        let disputed = a.disputer.is_some();
        if a.settled || (!disputed && env.ledger().timestamp() < a.expires_at) {
            return Ok(false);
        }
        if let Some(case) = tholos::case(&env, &assertion_id) {
            if !tholos::settle(&env, &case, &mut a)? {
                return Ok(false);
            }
            if disputed {
                AssertionResolved {
                    assertion_id: assertion_id.clone(),
                    truthful: a.truthful,
                }
                .publish(&env);
            }
        } else if disputed && !a.resolved {
            return Ok(false);
        }
        let cfg = config(&env);
        let bond = u128::from(a.bond);
        let (pay, burned) = if disputed {
            let burn = bond
                .checked_mul(cfg.burned_bond_bps.into())
                .ok_or(Error::Overflow)?
                / 10_000;
            (
                bond.checked_mul(2)
                    .and_then(|n| n.checked_sub(burn))
                    .ok_or(Error::Overflow)?,
                burn,
            )
        } else {
            a.truthful = true;
            (bond, 0)
        };
        let token = TokenClient::new(&env, &cfg.token);
        let escrow = env.current_contract_address();
        if burned != 0 {
            token.burn(&escrow, &units(&cfg, burned)?);
        }
        let paid = if matches!(
            token.try_transfer(&escrow, winner(&a)?, &units(&cfg, pay)?),
            Ok(Ok(()))
        ) {
            pay
        } else {
            a.unpaid = pay;
            PayoutHeld {
                assertion_id: assertion_id.clone(),
                amount: pay,
            }
            .publish(&env);
            0
        };
        a.settled = true;
        env.storage().persistent().set(&assertion_id, &a);
        AssertionSettled {
            assertion_id,
            truthful: a.truthful,
            paid,
            burned,
        }
        .publish(&env);
        Ok(true)
    }

    pub fn claim_unpaid(env: Env, assertion_id: BytesN<32>) -> Result<(), Error> {
        let mut a = read(&env, &assertion_id)?;
        if !a.settled || a.unpaid == 0 {
            return Err(Error::NothingHeld);
        }
        let to = winner(&a)?.clone();
        to.require_auth();
        let amount = core::mem::take(&mut a.unpaid);
        env.storage().persistent().set(&assertion_id, &a);
        let cfg = config(&env);
        TokenClient::new(&env, &cfg.token).transfer(
            &env.current_contract_address(),
            &to,
            &units(&cfg, amount)?,
        );
        UnpaidClaimed {
            assertion_id,
            to,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn status_of(env: Env, assertion_id: BytesN<32>) -> Result<AssertionView, Error> {
        read(&env, &assertion_id)
    }
    pub fn market_of(env: Env, assertion_id: BytesN<32>) -> Result<BytesN<32>, Error> {
        Ok(read(&env, &assertion_id)?.market_id)
    }
    pub fn claim_of(env: Env, assertion_id: BytesN<32>) -> Result<Bytes, Error> {
        read(&env, &assertion_id)?;
        env.storage()
            .persistent()
            .get(&(symbol_short!("claim"), assertion_id))
            .ok_or(Error::UnknownAssertion)
    }
}
