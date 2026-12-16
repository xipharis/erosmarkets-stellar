//! A module's `eros_risk::Host`: ledger time, the event buffer, the trader index and the global
//! half of the collateral vault. Balances load on first use; [`SorobanHost::finish`] hands every
//! change of the call to the vault in one commit.

use crate::convert::key_of;
use crate::generated::{encode, EngineError};
use crate::state::Remote;
use crate::vault::{Commit, Key, Payout, Write};
use alloc::vec::Vec;
use eros_math::U256;
use eros_risk::collateral::{self, UserFundsS, VaultS};
use eros_risk::pod::{Addr, U256s};
use eros_risk::{Event, Host, RiskError, R};
use soroban_sdk::{Address, Bytes, BytesN, Env};

pub struct SorobanHost {
    remote: Remote,
    market: BytesN<32>,
    signers: soroban_sdk::Vec<Address>,
    now: u64,
    ledger: u64,
    events: Vec<u8>,
    vault: Option<VaultS>,
    users: Vec<UserFundsS>,
    keepers: Vec<(Addr, U256)>,
    sends: Vec<(Addr, U256)>,
    /// A trader registered in this call: (owner, row).
    registered: Option<(Addr, u32)>,
}

/// sha256 over each part prefixed by its length (u64 little-endian): the identifier digest.
pub fn digest(env: &Env, parts: &[&[u8]]) -> [u8; 32] {
    let mut b = Bytes::new(env);
    for p in parts {
        b.extend_from_array(&u64::try_from(p.len()).unwrap_or(u64::MAX).to_le_bytes());
        b.extend_from_slice(p);
    }
    env.crypto().sha256(&b).to_array()
}

/// sha256 of the concatenated parts: the signing digests.
pub fn sha256(env: &Env, parts: &[&[u8]]) -> [u8; 32] {
    let mut b = Bytes::new(env);
    for p in parts {
        b.extend_from_slice(p);
    }
    env.crypto().sha256(&b).to_array()
}

/// The signing domain of price observations: the vault contract on this network, so replacing an
/// engine module does not invalidate a publisher's setup.
pub fn observation_domain(r: &Remote) -> Result<[u8; 32], EngineError> {
    let env = &r.env;
    let me = key_of(&r.vault).ok_or(EngineError::InvalidDependency)?;
    let network = env.ledger().network_id().to_array();
    Ok(eros_risk::pricing::observation_domain(
        &|p| sha256(env, p),
        &me,
        &network,
    ))
}

impl SorobanHost {
    pub fn new(remote: &Remote, market: &BytesN<32>) -> Self {
        let env = &remote.env;
        Self {
            remote: remote.clone(),
            market: market.clone(),
            signers: soroban_sdk::Vec::new(env),
            now: env.ledger().timestamp(),
            ledger: u64::from(env.ledger().sequence()),
            events: Vec::new(),
            vault: None,
            users: Vec::new(),
            keepers: Vec::new(),
            sends: Vec::new(),
            registered: None,
        }
    }

    fn b32(&self, a: &Addr) -> BytesN<32> {
        self.remote.b32(a)
    }

    fn load_user(&mut self, owner: &Addr) -> usize {
        if let Some(i) = self.users.iter().position(|u| u.owner == *owner) {
            return i;
        }
        let u = self
            .remote
            .get_pod(Key::Funds(self.b32(owner)))
            .unwrap_or(UserFundsS {
                owner: *owner,
                ..UserFundsS::default()
            });
        self.users.push(u);
        self.users.len().saturating_sub(1)
    }

    pub fn user(&mut self, owner: &Addr) -> &mut UserFundsS {
        let i = self.load_user(owner);
        &mut self.users[i]
    }

    fn vault(&mut self) -> &mut VaultS {
        let r = &self.remote;
        self.vault
            .get_or_insert_with(|| r.get_pod(Key::Vault).unwrap_or_default())
    }

    /// Run a vault ledger operation of `collateral` on `owner`.
    pub fn with_vault<T>(
        &mut self,
        owner: &Addr,
        f: impl FnOnce(&mut VaultS, &mut UserFundsS, &mut dyn FnMut(Event)) -> R<T>,
    ) -> R<T> {
        let i = self.load_user(owner);
        self.vault();
        let Self {
            vault,
            users,
            events,
            ..
        } = self;
        let v = vault.as_mut().ok_or(RiskError::TransferFailed)?;
        f(v, &mut users[i], &mut |e| encode(&e, events))
    }

    /// Queue a token payout to `owner`; it runs in [`Self::finish`].
    pub fn send(&mut self, owner: &Addr, atoms: U256) {
        self.sends.push((*owner, atoms));
    }

    /// Commit `writes`, the balances, the events and the queued payouts to the vault.
    pub fn finish(self, mut writes: Vec<Write>) -> Result<(), EngineError> {
        let r = &self.remote;
        let env = &r.env;
        if let Some(v) = &self.vault {
            writes.push(r.write(Key::Vault, &[*v]));
        }
        for u in &self.users {
            writes.push(r.write(Key::Funds(self.b32(&u.owner)), &[*u]));
        }
        for (k, q) in &self.keepers {
            let key = Key::Keeper(self.market.clone(), self.b32(k));
            writes.push(r.write(key, &[U256s::of(*q)]));
        }
        if let Some((owner, row)) = &self.registered {
            let key = Key::Trader(self.market.clone(), self.b32(owner));
            writes.push(r.write(key, &[*row]));
        }
        let mut payouts = soroban_sdk::Vec::new(env);
        for (owner, atoms) in &self.sends {
            payouts.push_back(Payout {
                owner: self.b32(owner),
                atoms: i128::try_from(*atoms).map_err(|_| EngineError::Arith)?,
            });
        }
        r.client().commit(
            &env.current_contract_address(),
            &Commit {
                market_id: self.market.clone(),
                signers: self.signers,
                writes: soroban_sdk::Vec::from_iter(env, writes),
                events: Bytes::from_slice(env, &self.events),
                payouts,
            },
        );
        Ok(())
    }

    /// Record an address that authorized this call.
    pub fn signed_by(&mut self, a: &Address) {
        self.signers.push_back(a.clone());
    }
}

impl Host for SorobanHost {
    fn now(&self) -> u64 {
        self.now
    }

    fn slot(&self) -> u64 {
        self.ledger
    }

    #[inline(always)]
    fn emit(&mut self, e: Event) {
        if let Event::AccountRegistered { owner, index } = &e {
            self.registered = u32::try_from(*index).ok().map(|row| (*owner, row));
        }
        encode(&e, &mut self.events);
    }

    fn hash(&self, parts: &[&[u8]]) -> [u8; 32] {
        digest(&self.remote.env, parts)
    }

    fn sha256(&self, parts: &[&[u8]]) -> [u8; 32] {
        sha256(&self.remote.env, parts)
    }

    fn vault_credit_free(&mut self, owner: &Addr, atoms: U256) -> R<()> {
        collateral::credit_free(self.user(owner), atoms)
    }

    fn vault_debit_free(&mut self, owner: &Addr, atoms: U256) -> R<()> {
        collateral::debit_free(self.user(owner), atoms)
    }

    fn vault_fee_escrow_add(&mut self, owner: &Addr, amount_q: U256) -> R<()> {
        collateral::fee_escrow_add(self.user(owner), amount_q)
    }

    fn vault_total_fee_escrow_add(&mut self, amount_q: U256) -> R<()> {
        collateral::total_fee_escrow_add(self.vault(), amount_q)
    }

    fn vault_pay_fees(&mut self, owner: &Addr) -> R<U256> {
        self.with_vault(owner, |v, u, mut ev| collateral::pay_fees(v, u, &mut ev))
    }

    fn vault_unrecognize(&mut self, atoms: U256) -> R<()> {
        collateral::unrecognize(self.vault(), atoms)
    }

    fn vault_send(&mut self, owner: &Addr, atoms: U256) -> R<()> {
        self.send(owner, atoms);
        Ok(())
    }

    fn trader_row(&self, owner: &Addr) -> Option<Option<usize>> {
        if let Some((o, row)) = &self.registered {
            if o == owner {
                return Some(usize::try_from(*row).ok());
            }
        }
        let k = Key::Trader(self.market.clone(), self.b32(owner));
        let row: Option<u32> = self.remote.get_pod(k);
        Some(row.and_then(|r| usize::try_from(r).ok()))
    }

    fn keeper_q(&self, keeper: &Addr) -> U256 {
        if let Some((_, q)) = self.keepers.iter().find(|(k, _)| k == keeper) {
            return *q;
        }
        let k = Key::Keeper(self.market.clone(), self.b32(keeper));
        self.remote.get_pod::<U256s>(k).unwrap_or_default().get()
    }

    fn set_keeper_q(&mut self, keeper: &Addr, amount_q: U256) {
        match self.keepers.iter_mut().find(|(k, _)| k == keeper) {
            Some((_, q)) => *q = amount_q,
            None => self.keepers.push((*keeper, amount_q)),
        }
    }
}
