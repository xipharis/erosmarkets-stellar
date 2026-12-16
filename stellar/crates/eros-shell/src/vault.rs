//! The interface of `eros-vault`, the one contract that holds tokens and market state. Engine
//! modules keep no state of their own: they read entries from the vault as they need them and
//! hand every change back in a single [`Commit`], which the vault applies or rejects as a whole.

use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env, Vec};

/// Vault entries. Values are opaque bytes in the layouts of `eros_risk::state`.
#[contracttype]
#[derive(Clone)]
pub enum Key {
    /// Instance: [`Global`].
    Global,
    /// Instance: the module contracts allowed to commit.
    Modules,
    /// Vault totals.
    Vault,
    /// One owner's free balance and fee escrow.
    Funds(BytesN<32>),
    /// The address a 32-byte engine key stands for.
    Who(BytesN<32>),
    Config(BytesN<32>),
    Core(BytesN<32>),
    BookHead(BytesN<32>),
    /// (market, table, page).
    Page(BytesN<32>, u32, u32),
    /// (market, owner) -> trader row, u32 little-endian.
    Trader(BytesN<32>, BytesN<32>),
    /// (market, keeper) -> fee Q.
    Keeper(BytesN<32>, BytesN<32>),
    /// Backstop atoms earmarked to a market.
    Backstop(BytesN<32>),
}

/// Deployment constants, set once by the vault's constructor.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Global {
    pub governance: Address,
    pub token: Address,
    /// Token units per engine atom: `10^(decimals - 6)`.
    pub scale: i128,
    pub treasury: Address,
    pub registry: Address,
    pub resolution_authority: Address,
    pub backstop_allocator: Address,
    /// `PricingProfile` code: 0 Production, 1 FastTestnet.
    pub pricing_profile: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct Write {
    pub key: Key,
    pub value: Bytes,
}

/// A token payout to the address bound to `owner`.
#[contracttype]
#[derive(Clone)]
pub struct Payout {
    pub owner: BytesN<32>,
    pub atoms: i128,
}

/// Everything one module call changes.
#[contracttype]
#[derive(Clone)]
pub struct Commit {
    pub market_id: BytesN<32>,
    /// Addresses that authorized the call; the vault binds their keys on first use.
    pub signers: Vec<Address>,
    pub writes: Vec<Write>,
    /// Engine events in order, in the layout of `clients/src/engine-events.json`.
    pub events: Bytes,
    pub payouts: Vec<Payout>,
}

/// What every engine module answers.
#[contractclient(name = "ModuleClient")]
pub trait Module {
    /// The vault this module was deployed for.
    fn vault(env: Env) -> Address;
}

#[contractclient(name = "VaultClient")]
pub trait StateVault {
    fn config(env: Env) -> Global;
    /// The stored bytes of each key; `None` for an absent entry.
    fn load(env: Env, keys: Vec<Key>) -> Vec<Option<Bytes>>;
    /// Apply `c`. Only a pinned module may call it, as itself.
    fn commit(env: Env, module: Address, c: Commit);
}
