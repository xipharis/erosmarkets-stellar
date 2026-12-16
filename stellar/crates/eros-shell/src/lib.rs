//! Shared by every engine module contract. The economics live in `eros-risk` and `eros-book`; this
//! crate connects them to Soroban: the vault that holds the state, the engine's `Host`, the
//! generated errors, events and views, and the helpers a contract entry point is built from.
//!
//! Amounts named `atoms` are six-decimal USDC atoms; token units differ by `Global::scale`.
#![no_std]

extern crate alloc;

pub mod convert;
pub mod generated;
pub mod host;
pub mod state;
pub mod types;
pub mod vault;

use alloc::vec::Vec;
use convert::key_of;
use eros_book::Book;
use eros_math::U256;
use eros_risk::engine::Tables;
use eros_risk::{Addr, Engine, RiskError};
use generated::EngineError;
use host::SorobanHost;
use soroban_sdk::{contracttype, Address, BytesN, Env};
use state::{BookState, MarketState, Remote};
use vault::{Global, Key};

pub type Res<T> = Result<T, EngineError>;

/// Entries are extended when they have less than this left, so a live market is never archived.
pub const TTL_THRESHOLD: u32 = 518_400; // about 30 days of 5-second ledgers
pub const TTL_EXTEND_TO: u32 = 1_036_800; // about 60 days

#[contracttype]
pub enum ModuleKey {
    Vault,
}

/// A module's constructor: remember the vault it works on.
pub fn init_module(env: &Env, vault: &Address) {
    env.storage().instance().set(&ModuleKey::Vault, vault);
}

/// The vault a module works on.
pub fn vault_of(env: &Env) -> Res<Address> {
    let s = env.storage().instance();
    s.get(&ModuleKey::Vault)
        .ok_or(EngineError::InvalidDependency)
}

/// One module call.
pub struct Call {
    pub r: Remote,
    signer: Option<(Address, Addr)>,
}

impl Call {
    /// A call anyone may make.
    pub fn open(env: &Env) -> Res<Self> {
        let s = env.storage().instance();
        s.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        let vault = vault_of(env)?;
        Ok(Self {
            r: Remote::new(env, vault),
            signer: None,
        })
    }

    /// A call `a` authorized.
    pub fn by(env: &Env, a: &Address) -> Res<Self> {
        a.require_auth();
        let mut c = Self::open(env)?;
        c.signer = Some((a.clone(), key_of(a).ok_or(EngineError::BadArgument)?));
        Ok(c)
    }

    /// A call by the address `pick` takes from the deployment constants.
    pub fn by_role(env: &Env, pick: impl FnOnce(Global) -> Address) -> Res<Self> {
        let vault = Self::open(env)?.r.config();
        Self::by(env, &pick(vault))
    }

    /// The signer's engine key (the zero key when nobody signed).
    pub fn key(&self) -> Addr {
        self.signer.as_ref().map_or([0; 32], |(_, k)| *k)
    }

    fn host(&self, id: &BytesN<32>) -> SorobanHost {
        let mut h = SorobanHost::new(&self.r, id);
        if let Some((a, _)) = &self.signer {
            h.signed_by(a);
        }
        h
    }

    /// Run `f` on one market's engine and commit everything it changed.
    pub fn run<T>(
        &self,
        id: &BytesN<32>,
        f: impl FnOnce(&mut Engine<'_, SorobanHost>) -> Result<T, RiskError>,
    ) -> Res<T> {
        once(f, |f| self.run_engine(id, f))
    }

    /// As [`Self::run`], with the market's order book.
    pub fn run_book<T>(
        &self,
        id: &BytesN<32>,
        f: impl FnOnce(&mut Book<'_>, &mut Engine<'_, SorobanHost>) -> Result<T, RiskError>,
    ) -> Res<T> {
        let mut f = Some(f);
        let mut out = None;
        self.run_both(id, &mut |b, e| {
            if let Some(f) = f.take() {
                out = Some(f(b, e)?);
            }
            Ok(())
        })?;
        out.ok_or(EngineError::BadState)
    }

    // The bodies below exist once per contract; the generic wrappers above only carry a result.

    fn run_engine(&self, id: &BytesN<32>, f: EngineFn<'_>) -> Res<()> {
        let mut s = MarketState::load(&self.r, id)?;
        let mut host = self.host(id);
        f(&mut engine(&mut s, &mut host))?;
        let mut w = Vec::new();
        s.save(&self.r, id, &mut w);
        host.finish(w)
    }

    fn run_both(&self, id: &BytesN<32>, f: BookFn<'_>) -> Res<()> {
        let [core, cfg, head] = self.r.load([
            Key::Core(id.clone()),
            Key::Config(id.clone()),
            Key::BookHead(id.clone()),
        ]);
        let mut s = MarketState::from_entries(&self.r, id, &core, &cfg)?;
        let mut b = BookState::from_entry(&self.r, id, &head);
        self.finish_both(id, &mut s, &mut b, f)
    }

    fn finish_both(
        &self,
        id: &BytesN<32>,
        s: &mut MarketState,
        b: &mut BookState,
        f: BookFn<'_>,
    ) -> Res<()> {
        let mut host = self.host(id);
        f(
            &mut Book::new(&mut b.hdr, &mut b.levels, &mut b.orders),
            &mut engine(s, &mut host),
        )?;
        let mut w = Vec::new();
        s.save(&self.r, id, &mut w);
        b.save(&self.r, id, &mut w);
        host.finish(w)
    }

    /// Store a new market built by `f`.
    pub fn create(&self, id: &BytesN<32>, f: BookFn<'_>) -> Res<()> {
        if self.r.load([Key::Core(id.clone())])[0].is_some() {
            return Err(EngineError::MarketExists);
        }
        let mut s = MarketState::empty(&self.r, id);
        let mut b = BookState::from_entry(&self.r, id, &None);
        self.finish_both(id, &mut s, &mut b, f)
    }

    /// Run `f` read-only at the current ledger time.
    pub fn view<T>(
        &self,
        id: &BytesN<32>,
        f: impl FnOnce(&Engine<'_, SorobanHost>) -> Result<T, RiskError>,
    ) -> Res<T> {
        once(
            |e: &mut Engine<'_, SorobanHost>| f(e),
            |f| self.view_engine(id, f),
        )
    }

    /// Run `f` on a private copy of the market and discard every change it makes: a what-if.
    pub fn trial<T>(
        &self,
        id: &BytesN<32>,
        f: impl FnOnce(&mut Engine<'_, SorobanHost>) -> Result<T, RiskError>,
    ) -> Res<T> {
        once(f, |f| self.view_engine(id, f))
    }

    fn view_engine(&self, id: &BytesN<32>, f: EngineFn<'_>) -> Res<()> {
        let mut s = MarketState::load(&self.r, id)?;
        let mut host = SorobanHost::new(&self.r, id);
        let t = Tables {
            rows: &mut s.rows,
            holders: &mut s.holders,
            cps: &mut s.cps,
        };
        f(&mut Engine::new_view(
            &mut s.m, t, &mut s.rv, &mut s.obs, &mut host,
        ))?;
        Ok(())
    }
}

type EngineFn<'a> = &'a mut dyn FnMut(&mut Engine<'_, SorobanHost>) -> Result<(), RiskError>;
type BookFn<'a> =
    &'a mut dyn FnMut(&mut Book<'_>, &mut Engine<'_, SorobanHost>) -> Result<(), RiskError>;

/// Pass a one-shot closure with a result through a non-generic runner.
fn once<T>(
    f: impl FnOnce(&mut Engine<'_, SorobanHost>) -> Result<T, RiskError>,
    run: impl FnOnce(EngineFn<'_>) -> Res<()>,
) -> Res<T> {
    let mut f = Some(f);
    let mut out = None;
    run(&mut |e| {
        if let Some(f) = f.take() {
            out = Some(f(e)?);
        }
        Ok(())
    })?;
    out.ok_or(EngineError::BadState)
}

/// Opens a mutating call at the monotonic economic time.
fn engine<'a>(s: &'a mut MarketState, host: &'a mut SorobanHost) -> Engine<'a, SorobanHost> {
    let t = Tables {
        rows: &mut s.rows,
        holders: &mut s.holders,
        cps: &mut s.cps,
    };
    Engine::new(&mut s.m, t, &mut s.rv, &mut s.obs, host)
}

/// A positive amount.
pub fn atoms_of(v: i128) -> Res<U256> {
    U256::try_from(v)
        .ok()
        .filter(|x| *x != U256::ZERO)
        .ok_or(EngineError::BadArgument)
}

pub fn atoms_out(v: U256) -> Res<i128> {
    i128::try_from(v).map_err(|_| EngineError::Arith)
}

/// Unwrap for interface methods that declare no error type.
pub fn ok<T>(env: &Env, r: Res<T>) -> T {
    match r {
        Ok(v) => v,
        Err(e) => soroban_sdk::panic_with_error!(env, e),
    }
}
