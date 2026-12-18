//! eros-account: moves money between the vault and a market (collateral, reserve, claims, keeper
//! fees) and records prices: signed index observations and samples of the book.
#![no_std]

use eros_shell::convert::key_of;
use eros_shell::generated::EngineError;
use eros_shell::types::ObservationArgs;
use eros_shell::{atoms_of, atoms_out, init_module, Call, Res};
use soroban_sdk::{contract, contractimpl, Address, Bytes, BytesN, Env};

#[contract]
pub struct ErosAccount;

#[contractimpl]
impl ErosAccount {
    pub fn __constructor(env: Env, vault: Address) {
        init_module(&env, &vault);
    }

    /// The vault this module works on.
    pub fn vault(env: Env) -> Res<Address> {
        eros_shell::vault_of(&env)
    }

    /// Free balance into a market as trading collateral; registers a first-time trader.
    pub fn allocate(env: Env, owner: Address, market_id: BytesN<32>, atoms: i128) -> Res<()> {
        let c = Call::by(&env, &owner)?;
        let a = atoms_of(atoms)?;
        c.run(&market_id, |e| e.vault_allocate(&c.key(), a, false))
    }

    /// Free balance into a market's reserve, for reserve shares. Refused once the market is
    /// active, when the same money would earn no shares: see `donate_reserve`.
    pub fn allocate_reserve(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        atoms: i128,
    ) -> Res<()> {
        reserve(&env, &owner, &market_id, atoms, false)
    }

    /// A gift of `owner`'s free balance to an active market's reserve. It buys no shares and
    /// cannot be redeemed.
    pub fn donate_reserve(env: Env, owner: Address, market_id: BytesN<32>, atoms: i128) -> Res<()> {
        reserve(&env, &owner, &market_id, atoms, true)
    }

    /// Collateral back from a market to the free balance, if the account stays safe.
    pub fn release(env: Env, owner: Address, market_id: BytesN<32>, atoms: i128) -> Res<()> {
        let c = Call::by(&env, &owner)?;
        let a = atoms_of(atoms)?;
        c.run(&market_id, |e| e.release(&c.key(), a))
    }

    /// Pay `owner`'s settled entitlement to `owner`; anyone may call it.
    pub fn claim(env: Env, market_id: BytesN<32>, owner: Address) -> Res<i128> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        Call::open(&env)?
            .run(&market_id, |e| e.custody_claim(&k))
            .and_then(atoms_out)
    }

    /// As `claim`, named for the engine specification's `claimTrader`: it pays the whole
    /// entitlement at once, and answers `BadState` before claims open.
    pub fn claim_trader(env: Env, market_id: BytesN<32>, owner: Address) -> Res<i128> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        Call::open(&env)?
            .run(&market_id, |e| e.claim_trader(&k))
            .and_then(atoms_out)
    }

    /// Start a reserve holder's seven-day redemption notice.
    pub fn reserve_notice(env: Env, owner: Address, market_id: BytesN<32>) -> Res<()> {
        let c = Call::by(&env, &owner)?;
        c.run(&market_id, |e| e.rv_notice(&c.key()))
    }

    /// Escrow a holder's reserve redemption for `claim`; anyone may call it.
    pub fn redeem_reserve(env: Env, market_id: BytesN<32>, owner: Address) -> Res<i128> {
        let k = key_of(&owner).ok_or(EngineError::BadArgument)?;
        Call::open(&env)?
            .run(&market_id, |e| e.redeem_reserve(&k))
            .and_then(atoms_out)
    }

    /// Escrow the treasury's share for `claim` by the treasury; anyone may call it.
    pub fn withdraw_treasury(env: Env, market_id: BytesN<32>) -> Res<i128> {
        Call::open(&env)?
            .run(&market_id, |e| e.withdraw_treasury())
            .and_then(atoms_out)
    }

    /// A keeper's whole fee atoms from this market to their free balance.
    pub fn withdraw_keeper(env: Env, keeper: Address, market_id: BytesN<32>) -> Res<i128> {
        let c = Call::by(&env, &keeper)?;
        c.run(&market_id, |e| e.withdraw_keeper(&c.key()))
            .and_then(atoms_out)
    }

    /// Submit an index observation signed by the listing's index key over
    /// `observation_message(domain, observation)`. Anyone may relay it.
    pub fn submit_observation(
        env: Env,
        market_id: BytesN<32>,
        observation: ObservationArgs,
        signature: BytesN<64>,
    ) -> Res<()> {
        let o = observation.to_observation(&market_id);
        Call::open(&env)?.run(&market_id, |e| {
            let signer = e.m.price.source_signer;
            let d = e.observation_digest(&o);
            // Traps when the signature is not valid.
            env.crypto().ed25519_verify(
                &BytesN::from_array(&env, &signer),
                &Bytes::from_array(&env, &d),
                &signature,
            );
            e.submit_observation(&o, &signer, d)
        })
    }

    /// Record one sample of the book's depth; true when it sealed an observation.
    pub fn sample_perp(env: Env, market_id: BytesN<32>) -> Res<bool> {
        Call::open(&env)?.run_book(&market_id, |b, e| e.sample_perp(b))
    }
}

/// The engine takes reserve money the same way at any time but mints shares only before
/// activation; `active` is what the caller believes, so the money never changes meaning on its way.
fn reserve(env: &Env, owner: &Address, id: &BytesN<32>, atoms: i128, active: bool) -> Res<()> {
    let c = Call::by(env, owner)?;
    let a = atoms_of(atoms)?;
    c.run(id, |e| {
        if (e.m.acct.active != 0) != active {
            return Err(eros_risk::RiskError::BadState);
        }
        e.vault_allocate(&c.key(), a, true)
    })
}
