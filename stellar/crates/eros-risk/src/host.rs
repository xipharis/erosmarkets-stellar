//! The host supplies the clock, collects events and handles custody in the same transaction.
//! Signatures are verified before the state machine receives its inputs.

use crate::error::R;
use crate::event::Event;
use crate::pod::Addr;
use eros_math::U256;

pub trait Host {
    /// Raw unix time (the engine applies the monotonic guard).
    fn now(&self) -> u64;
    /// Current ledger sequence number.
    fn slot(&self) -> u64;
    fn emit(&mut self, e: Event);
    /// A 32-byte digest of the concatenated parts. Used
    /// only for identifiers that are compared for equality (profile, listing, book fingerprints).
    fn hash(&self, parts: &[&[u8]]) -> [u8; 32];
    /// Plain sha256 of the concatenated parts (no length prefixes): the signing digests.
    fn sha256(&self, parts: &[&[u8]]) -> [u8; 32];

    // ---------------------------------------------------------------- CollateralVault (global half)
    // The per-market half (market atoms, debit, keeper pool, claims) is engine storage.
    /// `freeAtoms[owner] += atoms` (the target of `release`).
    fn vault_credit_free(&mut self, owner: &Addr, atoms: U256) -> R<()>;
    /// `freeAtoms[owner] -= atoms` (the source of `allocate`).
    fn vault_debit_free(&mut self, owner: &Addr, atoms: U256) -> R<()>;
    /// `feeEscrowQ[owner] += amountQ`.
    fn vault_fee_escrow_add(&mut self, owner: &Addr, amount_q: U256) -> R<()>;
    /// `totalFeeEscrowQ += amountQ`.
    fn vault_total_fee_escrow_add(&mut self, amount_q: U256) -> R<()>;
    /// `_payFees(owner)`: whole atoms of the fee escrow to the free balance (emits `FeesPaid`).
    fn vault_pay_fees(&mut self, owner: &Addr) -> R<U256>;
    /// `recognizedAtoms -= atoms` (a claim leaves custody).
    fn vault_unrecognize(&mut self, atoms: U256) -> R<()>;
    /// The token transfer of a claim: `atoms` from the vault to the owner.
    fn vault_send(&mut self, owner: &Addr, atoms: U256) -> R<()>;

    // ---------------------------------------------------------------- trader index
    /// The row recorded for `owner`: `None` when this host keeps no index (the engine scans),
    /// `Some(None)` when the index has no entry.
    fn trader_row(&self, _owner: &Addr) -> Option<Option<usize>> {
        None
    }

    // ---------------------------------------------------------------- per-keeper ledger
    /// `keeperQ[keeper]` of this market (a per-(market, keeper) account on-chain).
    fn keeper_q(&self, keeper: &Addr) -> U256;
    fn set_keeper_q(&mut self, keeper: &Addr, amount_q: U256);
}
