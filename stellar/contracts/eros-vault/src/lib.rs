//! eros-vault: holds the collateral token and the state of every market. Owners deposit and
//! withdraw here directly. Everything else changes only through [`StateVault::commit`], which
//! accepts calls from the engine modules governance pinned: a module is trusted with all state
//! and funds, exactly as code inside this contract would be. The engine is split this way because
//! it does not fit one contract (131,072 bytes of Wasm).
#![no_std]
#![allow(clippy::too_many_arguments)]

extern crate alloc;

use bytemuck::Pod;
use eros_math::pricing::PricingProfile;
use eros_risk::collateral::{self, UserFundsS, VaultS};
use eros_risk::{Addr, Event};
use eros_shell::convert::{key_of, u256};
use eros_shell::generated::EngineError;
use eros_shell::types::{VaultBalance, VaultTotals};
use eros_shell::vault::{Commit, Global, Key, ModuleClient, StateVault};
use eros_shell::{atoms_of, atoms_out, ok, Res, TTL_EXTEND_TO, TTL_THRESHOLD};
use soroban_sdk::{
    contract, contractevent, contractimpl, token, Address, Bytes, BytesN, ContractExecutable, Env,
    IntoVal, TryFromVal, Val, Vec,
};

/// Every engine event of one call, in order, in the layout of `clients/src/engine-events.json`.
/// One batch per call keeps a full book sweep inside the network's 16 KiB event limit.
#[contractevent(topics = ["engine"])]
pub struct EngineEvents {
    #[topic]
    pub market_id: BytesN<32>,
    pub events: Bytes,
}

/// Leaves room for the token's own events under the 16,384-byte limit.
pub const MAX_EVENT_BYTES: u32 = 15_000;

#[contractevent(topics = ["modules"])]
pub struct ModulesSet {
    pub modules: Vec<Address>,
}

#[contractevent(topics = ["backstop"])]
pub struct BackstopFunded {
    #[topic]
    pub market_id: BytesN<32>,
    pub atoms: i128,
    pub earmarked_atoms: i128,
}

fn global(env: &Env) -> Res<Global> {
    let s = env.storage().instance();
    s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    s.get(&Key::Global).ok_or(EngineError::InvalidDependency)
}

fn put<V: IntoVal<Env, Val>>(env: &Env, k: &Key, v: &V) {
    env.storage().persistent().set(k, v);
    renew(env, k);
}

fn renew(env: &Env, k: &Key) {
    let s = env.storage().persistent();
    s.extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// An entry, renewed: whatever a live market or account still reads is never archived.
fn get<V: TryFromVal<Env, Val>>(env: &Env, k: &Key) -> Option<V> {
    let v = env.storage().persistent().get(k)?;
    renew(env, k);
    Some(v)
}

fn put_pod<T: Pod>(env: &Env, k: &Key, v: &T) {
    put(env, k, &Bytes::from_slice(env, bytemuck::bytes_of(v)));
}

fn get_pod<T: Pod + Default>(env: &Env, k: &Key) -> T {
    let mut v = T::default();
    if let Some(b) = get::<Bytes>(env, k) {
        b.copy_into_slice(bytemuck::bytes_of_mut(&mut v));
    }
    v
}

/// Record that `a`'s engine key stands for `a`. An account key and a contract id have the same
/// size, so a key already bound to a different address is refused.
fn bind(env: &Env, a: &Address) -> Res<Addr> {
    let key = key_of(a).ok_or(EngineError::BadArgument)?;
    let k = Key::Who(BytesN::from_array(env, &key));
    match get::<Address>(env, &k) {
        Some(known) if known == *a => Ok(key),
        Some(_) => Err(EngineError::AddressConflict),
        None => {
            put(env, &k, a);
            Ok(key)
        }
    }
}

/// `atoms` as token units.
fn units(g: &Global, atoms: i128) -> Res<i128> {
    atoms.checked_mul(g.scale).ok_or(EngineError::Arith)
}

fn pay(env: &Env, g: &Global, to: &Address, atoms: i128) -> Res<()> {
    let me = env.current_contract_address();
    token::TokenClient::new(env, &g.token).transfer(&me, to, &units(g, atoms)?);
    Ok(())
}

/// `atoms` from `from`, who authorized this call; the exact amount must arrive.
fn receive(env: &Env, g: &Global, from: &Address, atoms: i128) -> Res<()> {
    let t = token::TokenClient::new(env, &g.token);
    let me = env.current_contract_address();
    let n = units(g, atoms)?;
    let before = t.balance(&me);
    t.transfer(from, &me, &n);
    if t.balance(&me).checked_sub(before) != Some(n) {
        return Err(EngineError::TransferFailed);
    }
    Ok(())
}

/// A ledger operation of `collateral` on `owner`'s account, who authorized this call.
fn account<T>(
    env: &Env,
    owner: &Address,
    f: impl FnOnce(&mut VaultS, &mut UserFundsS, &mut dyn FnMut(Event)) -> eros_risk::R<T>,
) -> Res<T> {
    owner.require_auth();
    let key = bind(env, owner)?;
    let funds = Key::Funds(BytesN::from_array(env, &key));
    let mut v: VaultS = get_pod(env, &Key::Vault);
    let mut u: UserFundsS = get_pod(env, &funds);
    u.owner = key;
    let mut events = Bytes::new(env);
    let out = f(&mut v, &mut u, &mut |e| {
        let mut b = alloc::vec::Vec::new();
        eros_shell::generated::encode(&e, &mut b);
        events.extend_from_slice(&b);
    })?;
    put_pod(env, &Key::Vault, &v);
    put_pod(env, &funds, &u);
    publish(env, &BytesN::from_array(env, &[0; 32]), events)?;
    Ok(out)
}

fn publish(env: &Env, market_id: &BytesN<32>, events: Bytes) -> Res<()> {
    if events.len() > MAX_EVENT_BYTES {
        return Err(EngineError::EventsTooLarge);
    }
    if !events.is_empty() {
        EngineEvents {
            market_id: market_id.clone(),
            events,
        }
        .publish(env);
    }
    Ok(())
}

#[contract]
pub struct ErosVault;

#[contractimpl]
impl ErosVault {
    pub fn __constructor(
        env: Env,
        governance: Address,
        token: Address,
        treasury: Address,
        registry: Address,
        resolution_authority: Address,
        backstop_allocator: Address,
        pricing_profile: u32,
    ) -> Res<()> {
        if pricing_profile > PricingProfile::FastTestnet as u32 {
            return Err(EngineError::InvalidDependency);
        }
        let scale = token::TokenClient::new(&env, &token)
            .decimals()
            .checked_sub(6)
            .filter(|d| *d <= 12)
            .and_then(|d| 10i128.checked_pow(d))
            .ok_or(EngineError::BadToken)?;
        bind(&env, &treasury)?;
        let g = Global {
            governance,
            token,
            scale,
            treasury,
            registry,
            resolution_authority,
            backstop_allocator,
            pricing_profile,
        };
        env.storage().instance().set(&Key::Global, &g);
        Ok(())
    }

    /// Pin the module contracts that may change market state (governance). Replacing a module is
    /// how the engine is upgraded. Each must be a contract deployed for this vault, which
    /// catches a mistyped address; what the code does is for governance to verify.
    pub fn set_modules(env: Env, modules: Vec<Address>) -> Res<()> {
        global(&env)?.governance.require_auth();
        let me = env.current_contract_address();
        for m in modules.iter() {
            if ModuleClient::new(&env, &m).try_vault() != Ok(Ok(me.clone())) {
                return Err(EngineError::InvalidDependency);
            }
        }
        env.storage().instance().set(&Key::Modules, &modules);
        ModulesSet { modules }.publish(&env);
        Ok(())
    }

    pub fn modules(env: Env) -> Vec<Address> {
        let s = env.storage().instance();
        s.get(&Key::Modules).unwrap_or(Vec::new(&env))
    }

    /// Replace this contract's code (governance).
    pub fn upgrade(env: Env, wasm_hash: BytesN<32>) -> Res<()> {
        global(&env)?.governance.require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(wasm_hash));
        Ok(())
    }

    /// Move `atoms` from `owner` into the vault as free balance.
    pub fn deposit(env: Env, owner: Address, atoms: i128) -> Res<()> {
        let a = atoms_of(atoms)?;
        account(&env, &owner, |v, u, mut ev| {
            collateral::deposit(v, u, a, &mut ev)
        })?;
        receive(&env, &global(&env)?, &owner, atoms)
    }

    /// Pay `atoms` of `owner`'s free balance out.
    pub fn withdraw(env: Env, owner: Address, atoms: i128) -> Res<()> {
        let a = atoms_of(atoms)?;
        account(&env, &owner, |v, u, _| collateral::withdraw(v, u, a))?;
        pay(&env, &global(&env)?, &owner, atoms)
    }

    /// Whole atoms of `owner`'s fee escrow to their free balance; returns the atoms.
    pub fn withdraw_fees(env: Env, owner: Address) -> Res<i128> {
        account(&env, &owner, |v, u, mut ev| {
            collateral::pay_fees(v, u, &mut ev)
        })
        .and_then(atoms_out)
    }

    /// Earmark backstop funds to a market (the backstop allocator).
    pub fn backstop_fund(env: Env, market_id: BytesN<32>, atoms: i128) -> Res<()> {
        let g = global(&env)?;
        g.backstop_allocator.require_auth();
        let s = env.storage().persistent();
        if !s.has(&Key::Core(market_id.clone())) {
            return Err(EngineError::UnknownMarket);
        }
        atoms_of(atoms)?;
        let k = Key::Backstop(market_id.clone());
        let had: i128 = s.get(&k).unwrap_or(0);
        let total = had.checked_add(atoms).ok_or(EngineError::Arith)?;
        put(&env, &k, &total);
        receive(&env, &g, &g.backstop_allocator, atoms)?;
        BackstopFunded {
            market_id,
            atoms,
            earmarked_atoms: total,
        }
        .publish(&env);
        Ok(())
    }

    /// Free balance and fee escrow of `owner`.
    pub fn balance(env: Env, owner: Address) -> Res<VaultBalance> {
        let k = BytesN::from_array(&env, &key_of(&owner).ok_or(EngineError::BadArgument)?);
        let bound = get::<Address>(&env, &Key::Who(k.clone()));
        if bound.is_some_and(|a| a != owner) {
            return Err(EngineError::AddressConflict);
        }
        let u: UserFundsS = get_pod(&env, &Key::Funds(k));
        Ok(VaultBalance {
            free_atoms: atoms_out(u.free_atoms.get())?,
            fee_escrow_q: u256(&env, u.fee_escrow_q.get()),
        })
    }

    pub fn totals(env: Env) -> Res<VaultTotals> {
        let v: VaultS = get_pod(&env, &Key::Vault);
        Ok(VaultTotals {
            recognized_atoms: atoms_out(v.recognized_atoms.get())?,
            total_fee_escrow_q: u256(&env, v.total_fee_escrow_q.get()),
        })
    }

    /// Backstop atoms earmarked to a market.
    pub fn backstop(env: Env, market_id: BytesN<32>) -> i128 {
        let s = env.storage().persistent();
        s.get(&Key::Backstop(market_id)).unwrap_or(0)
    }
}

#[contractimpl]
impl StateVault for ErosVault {
    fn config(env: Env) -> Global {
        ok(&env, global(&env))
    }

    fn load(env: Env, keys: Vec<Key>) -> Vec<Option<Bytes>> {
        let s = env.storage().instance();
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        let mut out = Vec::new(&env);
        for k in keys.iter() {
            // The vault's own entries are not byte blobs and are no module's to read.
            let own = matches!(k, Key::Who(_) | Key::Backstop(_));
            out.push_back(if own { None } else { get(&env, &k) });
        }
        out
    }

    fn commit(env: Env, module: Address, c: Commit) {
        let r = apply(&env, &module, c);
        ok(&env, r);
    }
}

fn apply(env: &Env, module: &Address, c: Commit) -> Res<()> {
    module.require_auth();
    if !ErosVault::modules(env.clone()).contains(module) {
        return Err(EngineError::Unauthorized);
    }
    for a in c.signers.iter() {
        bind(env, &a)?;
    }
    for w in c.writes.iter() {
        // Entries this contract keeps for itself are not a module's to write.
        if matches!(
            w.key,
            Key::Global | Key::Modules | Key::Who(_) | Key::Backstop(_)
        ) {
            return Err(EngineError::Unauthorized);
        }
        put(env, &w.key, &w.value);
    }
    publish(env, &c.market_id, c.events)?;
    if !c.payouts.is_empty() {
        let g = global(env)?;
        for p in c.payouts.iter() {
            let to: Address = get(env, &Key::Who(p.owner)).ok_or(EngineError::TransferFailed)?;
            pay(env, &g, &to, p.atoms)?;
        }
    }
    Ok(())
}
