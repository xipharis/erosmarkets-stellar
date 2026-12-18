//! One root holds every spot market, book, trading balance and backing pool.
//! Optional transferable complete sets use the same WASM as a token.
#![no_std]

extern crate alloc;

mod balances;
mod book;
mod spot;
mod token;
mod vault;
pub use balances::{Position, SpotAccount, SpotTotals};
pub use book::{OrderInfo, SpotOrder, Top};
pub use spot::Spot;
pub use vault::OutcomeVault;

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token::TokenClient, Address, BytesN, Env,
    IntoVal, TryFromVal, Val,
};

#[contract]
pub struct Native;

#[contracterror]
#[derive(Debug, Eq, PartialEq, Copy, Clone)]
#[repr(u32)]
pub enum Error {
    BadConfig = 1,
    AlreadyBound = 2,
    NotBound = 3,
    NotListed = 4,
    BindingMismatch = 5,
    IssuanceClosed = 6,
    CapExceeded = 7,
    ZeroAmount = 8,
    Resolved = 9,
    NotResolved = 10,
    FinalityNotAccepted = 11,
    InvalidPricePending = 12,
    BadSettlementPrice = 13,
    BadListing = 14,
    BadOutcome = 15,
    ConflictingFinalOutcome = 16,
    ScheduledHaltNotYet = 17,
    MarketExists = 18,
    Overflow = 19,
    BadDecimals = 20,
    InexactTransfer = 21,
    VaultExists = 22,
    NoVault = 23,
    WrongInstance = 24,
    BadAmount = 25,
    InsufficientBalance = 26,
    InsufficientAllowance = 27,
    BadExpiry = 28,
    BadRecipient = 29,
    TradingClosed = 30,
    NotLive = 31,
    NotOwner = 32,
    BookFull = 33,
    BadTick = 34,
    BadSize = 35,
    BadMaxFills = 36,
    PostOnlyCrosses = 37,
    BadOrderKind = 38,
    NoAccount = 39,
    AlreadyClaimed = 40,
    BookInvariant = 41,
}

pub(crate) type Id = BytesN<32>;
type Res<T> = Result<T, Error>;
const WAD: u128 = 1_000_000_000_000_000_000;
const HALF: u128 = WAD / 2;

#[contracttype]
#[derive(Clone, Debug)]
pub enum Init {
    /// Governance, trusted oracle (registry and resolver), collateral SAC.
    Vault(Address, Address, Address),
    /// Issuing vault, market id, true for YES. Created by the vault.
    Outcome(Address, BytesN<32>, bool),
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    pub governance: Address,
    pub oracle: Address,
    pub token: Address,
    pub scale: i128,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct TokenInfo {
    pub issuer: Address,
    pub market_id: BytesN<32>,
    pub yes: bool,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    Token,
    Spot(BytesN<32>),
    Vault(BytesN<32>),
    Balance(Address),
    Allowance(Address, Address),
    Supply,
    Totals(BytesN<32>),
    Account(BytesN<32>, Address),
    Trader(BytesN<32>, u32),
    Head(BytesN<32>, bool),
    Page(BytesN<32>, bool, u32, u32),
}

fn renew(e: &Env) -> u32 {
    let n = e.storage().max_ttl().min(6_000_000);
    e.storage().instance().extend_ttl(n / 2, n);
    n
}

fn get<T: TryFromVal<Env, Val>>(e: &Env, k: &Key) -> Option<T>
where
    T::Error: core::fmt::Debug,
{
    let n = renew(e);
    let p = e.storage().persistent();
    let v = p.get(k)?;
    p.extend_ttl(k, n / 2, n);
    Some(v)
}

fn put<T: IntoVal<Env, Val>>(e: &Env, k: &Key, v: &T) {
    let n = renew(e);
    let p = e.storage().persistent();
    p.set(k, v);
    p.extend_ttl(k, n / 2, n);
}

fn cfg(e: &Env) -> Res<Config> {
    renew(e);
    e.storage()
        .instance()
        .get(&Key::Config)
        .ok_or(Error::WrongInstance)
}

fn ok<T>(env: &Env, r: Res<T>) -> T {
    r.unwrap_or_else(|err| soroban_sdk::panic_with_error!(env, err))
}

#[contractimpl]
impl Native {
    pub fn __constructor(env: Env, init: Init) -> Result<(), Error> {
        let s = env.storage().instance();
        match init {
            Init::Vault(governance, oracle, token) => {
                let decimals = TokenClient::new(&env, &token).decimals();
                let scale = 10i128
                    .checked_pow(decimals.checked_sub(6).ok_or(Error::BadDecimals)?)
                    .ok_or(Error::BadDecimals)?;
                s.set(
                    &Key::Config,
                    &Config {
                        governance,
                        oracle,
                        token,
                        scale,
                    },
                );
            }
            Init::Outcome(issuer, market_id, yes) => {
                s.set(
                    &Key::Token,
                    &TokenInfo {
                        issuer,
                        market_id,
                        yes,
                    },
                );
            }
        }
        renew(&env);
        Ok(())
    }

    pub fn config(env: Env) -> Result<Config, Error> {
        cfg(&env)
    }
}

#[cfg(test)]
mod tests;
