//! One market's state inside a module call: a `Config` entry (its listing and calibration, written
//! rarely), a `Core` entry (every scalar the engine updates), a book header, and five tables split
//! into pages. A page loads on first use and is written back only if it was changed, so the
//! footprint of a call is the state it touches.

use crate::generated::EngineError;
use crate::vault::{Global, Key, VaultClient, Write};
use alloc::boxed::Box;
use alloc::vec;
use alloc::vec::Vec;
use bytemuck::Pod;
use core::cell::OnceCell;
use core::marker::PhantomData;
use core::mem::{align_of, offset_of, size_of};
use core::ops::{Index, IndexMut};
use eros_book::{BookHeader, Level, Order, LEVELS};
use eros_risk::state::{
    ConfigState, CumS, ObsStore, ReserveHolder, ReserveVaultS, MAX_RESERVE_HOLDERS, MAX_TRADERS,
    RING,
};
use eros_risk::{Market, TraderRow};
use soroban_sdk::{Address, Bytes, BytesN, Env};

/// The order slab holds at most this many slots (slot 0 is the null order).
pub const MAX_ORDERS: usize = 16_384;

pub const ROWS: u32 = 0;
pub const HOLDERS: u32 = 1;
pub const CPS: u32 = 2;
pub const LEVEL_PAGES: u32 = 3;
pub const ORDERS: u32 = 4;

/// The vault, seen from one module call.
#[derive(Clone)]
pub struct Remote {
    pub env: Env,
    pub vault: Address,
}

impl Remote {
    pub fn new(env: &Env, vault: Address) -> Self {
        Self {
            env: env.clone(),
            vault,
        }
    }

    pub fn client(&self) -> VaultClient<'_> {
        VaultClient::new(&self.env, &self.vault)
    }

    pub fn config(&self) -> Global {
        self.client().config()
    }

    pub fn b32(&self, a: &[u8; 32]) -> BytesN<32> {
        BytesN::from_array(&self.env, a)
    }

    pub fn load<const N: usize>(&self, keys: [Key; N]) -> [Option<Bytes>; N] {
        let got = self
            .client()
            .load(&soroban_sdk::Vec::from_array(&self.env, keys));
        core::array::from_fn(|i| u32::try_from(i).ok().and_then(|i| got.get(i)).flatten())
    }

    fn load_into(&self, k: Key, out: &mut [u8]) -> bool {
        fill(&self.load([k])[0], out)
    }

    pub fn get_pod<T: Pod + Default>(&self, k: Key) -> Option<T> {
        let mut v = T::default();
        self.load_into(k, bytemuck::bytes_of_mut(&mut v))
            .then_some(v)
    }

    pub fn write<T: Pod>(&self, key: Key, v: &[T]) -> Write {
        Write {
            key,
            value: Bytes::from_slice(&self.env, bytemuck::cast_slice(v)),
        }
    }
}

/// Copy a stored entry over `out`; false when absent.
fn fill(b: &Option<Bytes>, out: &mut [u8]) -> bool {
    match b {
        // A length mismatch can only come from an incompatible module; the SDK traps on it.
        Some(b) => {
            b.copy_into_slice(out);
            true
        }
        None => false,
    }
}

// ------------------------------------------------------------------------- paged tables

/// Pages of 8-byte words, so every record type can be viewed in place.
struct Pages {
    remote: Remote,
    market: BytesN<32>,
    table: u32,
    words: usize,
    pages: Vec<OnceCell<Box<[u64]>>>,
    dirty: Vec<bool>,
}

impl Pages {
    fn key(&self, page: usize) -> Key {
        let p = u32::try_from(page).unwrap_or(u32::MAX);
        Key::Page(self.market.clone(), self.table, p)
    }

    #[inline(never)]
    fn page(&self, p: usize) -> &[u64] {
        self.pages[p].get_or_init(|| {
            let mut page = vec![0u64; self.words].into_boxed_slice();
            self.remote
                .load_into(self.key(p), bytemuck::cast_slice_mut(&mut page));
            page
        })
    }

    #[inline(never)]
    fn page_mut(&mut self, p: usize) -> &mut [u64] {
        self.page(p);
        self.dirty[p] = true;
        match self.pages[p].get_mut() {
            Some(page) => page,
            None => unreachable!(),
        }
    }

    #[inline(never)]
    fn save(&self, out: &mut Vec<Write>) {
        for (p, _) in self.dirty.iter().enumerate().filter(|(_, d)| **d) {
            out.push(self.remote.write(self.key(p), self.page(p)));
        }
    }
}

/// A table of `len` records in pages of `N`, addressed like a slice. An absent page reads as
/// zeroes, which is the empty value of every record type.
pub struct Paged<T, const N: usize> {
    pages: Pages,
    len: usize,
    _of: PhantomData<T>,
}

impl<T: Pod, const N: usize> Paged<T, N> {
    const WORDS: usize = {
        assert!(size_of::<T>().is_multiple_of(8) && align_of::<T>() <= 8);
        size_of::<[T; N]>() / 8
    };

    pub fn new(remote: &Remote, market: &BytesN<32>, table: u32, len: usize) -> Self {
        let n = len.div_ceil(N);
        Self {
            pages: Pages {
                remote: remote.clone(),
                market: market.clone(),
                table,
                words: Self::WORDS,
                pages: vec![OnceCell::new(); n],
                dirty: vec![false; n],
            },
            len,
            _of: PhantomData,
        }
    }

    pub fn save(&self, out: &mut Vec<Write>) {
        self.pages.save(out);
    }
}

impl<T: Pod, const N: usize> Index<usize> for Paged<T, N> {
    type Output = T;
    #[allow(clippy::arithmetic_side_effects)] // N is a nonzero constant
    fn index(&self, i: usize) -> &T {
        assert!(i < self.len);
        &bytemuck::cast_slice(self.pages.page(i / N))[i % N]
    }
}

impl<T: Pod, const N: usize> IndexMut<usize> for Paged<T, N> {
    #[allow(clippy::arithmetic_side_effects)] // N is a nonzero constant
    fn index_mut(&mut self, i: usize) -> &mut T {
        assert!(i < self.len);
        &mut bytemuck::cast_slice_mut(self.pages.page_mut(i / N))[i % N]
    }
}

// By path: with the trait in scope, `len` on arrays inside the SDK macros resolves to it.
impl<T: Pod, const N: usize> eros_book::Store<T> for Paged<T, N> {
    fn len(&self) -> usize {
        self.len
    }
}

// ------------------------------------------------------------------------- one market

/// Everything the engine updates, except the paged tables.
pub struct MarketState {
    pub m: Box<Market>,
    pub rv: ReserveVaultS,
    pub obs: ObsStore,
    pub rows: Paged<TraderRow, 1>,
    pub holders: Paged<ReserveHolder, 8>,
    pub cps: Paged<CumS, 16>,
    /// The stored `Config` and `Core` bytes, to skip writes that change nothing.
    was: Option<(Vec<u8>, Vec<u8>)>,
}

const CFG_AT: usize = offset_of!(Market, cfg);
const CFG_END: usize = CFG_AT + size_of::<ConfigState>();
const REST: usize = size_of::<Market>() - size_of::<ConfigState>();
const CORE_BYTES: usize = REST + size_of::<ReserveVaultS>() + size_of::<ObsStore>();

impl MarketState {
    pub fn empty(r: &Remote, id: &BytesN<32>) -> Self {
        Self {
            m: bytemuck::zeroed_box(),
            rv: ReserveVaultS::default(),
            obs: ObsStore::default(),
            rows: Paged::new(r, id, ROWS, MAX_TRADERS),
            holders: Paged::new(r, id, HOLDERS, MAX_RESERVE_HOLDERS),
            cps: Paged::new(r, id, CPS, 3 * RING),
            was: None,
        }
    }

    pub fn load(r: &Remote, id: &BytesN<32>) -> Result<Self, EngineError> {
        let [core, cfg] = r.load([Key::Core(id.clone()), Key::Config(id.clone())]);
        Self::from_entries(r, id, &core, &cfg)
    }

    /// The market whose `Core` and `Config` entries are `core_b` and `cfg_b`.
    pub fn from_entries(
        r: &Remote,
        id: &BytesN<32>,
        core_b: &Option<Bytes>,
        cfg_b: &Option<Bytes>,
    ) -> Result<Self, EngineError> {
        let mut s = Self::empty(r, id);
        let mut cfg = vec![0u8; size_of::<ConfigState>()];
        let mut core = vec![0u8; CORE_BYTES];
        if !fill(core_b, &mut core) || !fill(cfg_b, &mut cfg) {
            return Err(EngineError::UnknownMarket);
        }
        let mb = bytemuck::bytes_of_mut(&mut *s.m);
        mb[..CFG_AT].copy_from_slice(&core[..CFG_AT]);
        mb[CFG_AT..CFG_END].copy_from_slice(&cfg);
        mb[CFG_END..].copy_from_slice(&core[CFG_AT..REST]);
        let (rv, obs) = core[REST..].split_at(size_of::<ReserveVaultS>());
        bytemuck::bytes_of_mut(&mut s.rv).copy_from_slice(rv);
        bytemuck::bytes_of_mut(&mut s.obs).copy_from_slice(obs);
        s.was = Some((cfg, core));
        Ok(s)
    }

    pub fn save(&self, r: &Remote, id: &BytesN<32>, out: &mut Vec<Write>) {
        let mb = bytemuck::bytes_of(&*self.m);
        let cfg = &mb[CFG_AT..CFG_END];
        let mut core = Vec::with_capacity(CORE_BYTES);
        core.extend_from_slice(&mb[..CFG_AT]);
        core.extend_from_slice(&mb[CFG_END..]);
        core.extend_from_slice(bytemuck::bytes_of(&self.rv));
        core.extend_from_slice(bytemuck::bytes_of(&self.obs));
        let (cfg_same, core_same) = match &self.was {
            Some((c, r)) => (c.as_slice() == cfg, *r == core),
            None => (false, false),
        };
        if !cfg_same {
            out.push(r.write(Key::Config(id.clone()), cfg));
        }
        if !core_same {
            out.push(r.write(Key::Core(id.clone()), &core));
        }
        self.rows.save(out);
        self.holders.save(out);
        self.cps.save(out);
    }
}

/// One market's order book.
pub struct BookState {
    pub hdr: BookHeader,
    was: BookHeader,
    pub levels: Paged<[Level; 2], 16>,
    pub orders: Paged<Order, 16>,
}

impl BookState {
    pub fn load(r: &Remote, id: &BytesN<32>) -> Self {
        let [head] = r.load([Key::BookHead(id.clone())]);
        Self::from_entry(r, id, &head)
    }

    /// The book whose `BookHead` entry is `head` (empty when absent).
    pub fn from_entry(r: &Remote, id: &BytesN<32>, head: &Option<Bytes>) -> Self {
        let mut hdr = BookHeader::default();
        fill(head, bytemuck::bytes_of_mut(&mut hdr));
        Self {
            hdr,
            was: hdr,
            levels: Paged::new(r, id, LEVEL_PAGES, LEVELS),
            orders: Paged::new(r, id, ORDERS, MAX_ORDERS),
        }
    }

    pub fn save(&self, r: &Remote, id: &BytesN<32>, out: &mut Vec<Write>) {
        if self.hdr != self.was {
            out.push(r.write(Key::BookHead(id.clone()), &[self.hdr]));
        }
        self.levels.save(out);
        self.orders.save(out);
    }
}
