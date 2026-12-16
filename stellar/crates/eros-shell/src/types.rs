//! Call arguments and results that are not generated from the engine's own structs.

use crate::convert::{from_u256, key_of};
use crate::generated::EngineError;
use eros_book::{OrderKind, Place};
use eros_interfaces::EngineListing;
use eros_risk::pod::U256s;
use eros_risk::pricing::Observation;
use eros_risk::state::ListingS;
use soroban_sdk::{contracttype, Address, BytesN, Vec, U256};

/// One order (`Book.Place`).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlaceArgs {
    /// 0 = limit, 1 = immediate-or-cancel, 2 = post-only.
    pub kind: u32,
    pub is_buy: bool,
    pub reduce_only: bool,
    /// Price in thousandths, 1..=999.
    pub tick: u32,
    /// Lots of 0.001 claim.
    pub size: u64,
    /// Makers this order may examine.
    pub max_fills: u32,
    /// Last ledger the order can execute in; 0 = no expiry.
    pub expiry_ledger: u32,
}

impl PlaceArgs {
    pub fn to_place(&self) -> Result<Place, EngineError> {
        let kind = match self.kind {
            0 => OrderKind::Limit,
            1 => OrderKind::Ioc,
            2 => OrderKind::PostOnly,
            _ => return Err(EngineError::BadArgument),
        };
        Ok(Place {
            kind,
            is_buy: self.is_buy,
            reduce_only: self.reduce_only,
            tick: u16::try_from(self.tick).map_err(|_| EngineError::BadTick)?,
            size: self.size,
            max_fills: u8::try_from(self.max_fills).map_err(|_| EngineError::BadMaxFills)?,
            expiry_slot: u64::from(self.expiry_ledger),
        })
    }
}

/// A signed index observation (`PriceIngress.Observation`).
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ObservationArgs {
    pub source_id: BytesN<32>,
    pub sequence: u64,
    pub observed_at: u64,
    pub published_at: u64,
    pub price_wad: U256,
    pub impact_bid_wad: U256,
    pub impact_ask_wad: U256,
    pub bid_depth_lots: U256,
    pub ask_depth_lots: U256,
    pub source_rules_hash: BytesN<32>,
}

impl ObservationArgs {
    pub fn to_observation(&self, market_id: &BytesN<32>) -> Observation {
        Observation {
            market_id: market_id.to_array(),
            source_id: self.source_id.to_array(),
            sequence: self.sequence,
            observed_at: self.observed_at,
            published_at: self.published_at,
            price_wad: from_u256(&self.price_wad),
            impact_bid_wad: from_u256(&self.impact_bid_wad),
            impact_ask_wad: from_u256(&self.impact_ask_wad),
            bid_depth_lots: from_u256(&self.bid_depth_lots),
            ask_depth_lots: from_u256(&self.ask_depth_lots),
            source_rules_hash: self.source_rules_hash.to_array(),
        }
    }
}

pub fn listing_pod(l: &EngineListing) -> Result<ListingS, EngineError> {
    let key = |a: &Address| key_of(a).ok_or(EngineError::InvalidListing);
    let wide = |v: &U256| U256s::of(from_u256(v));
    Ok(ListingS {
        market_id: l.market_id.to_array(),
        token: key(&l.token)?,
        registry: key(&l.registry)?,
        resolution_authority: key(&l.resolution_authority)?,
        monitor: key(&l.monitor)?,
        governance: key(&l.governance)?,
        source_hash: l.source_hash.to_array(),
        rules_hash: l.rules_hash.to_array(),
        index_source_id: l.index_source_id.to_array(),
        index_signer: l.index_signer.to_array(),
        index_rules_hash: l.index_rules_hash.to_array(),
        scheduled_t: l.scheduled_t,
        listed_at: l.listed_at,
        capture_grace_secs: l.capture_grace_secs,
        void_secs: l.void_secs,
        min_order_lots: l.min_order_lots,
        max_order_lots: l.max_order_lots,
        max_liq_lots_per_slot: l.max_liq_lots_per_ledger,
        fallback_price_wad: wide(&l.fallback_price_wad),
        deployment_cap_x: wide(&l.deployment_cap_x),
        depth_n_lots: wide(&l.depth_n_lots),
        max_spread_wad: wide(&l.max_spread_wad),
        bootstrap_band_wad: wide(&l.bootstrap_band_wad),
        max_traders: l.max_traders,
        fallback_listed: u8::from(l.fallback_listed),
        template: u8::try_from(l.template).map_err(|_| EngineError::InvalidListing)?,
        funding_enabled: u8::from(l.funding_enabled),
        _pad: 0,
    })
}

/// What a liquidation call did.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiquidationReport {
    pub result: u32,
    pub mode: u32,
    pub takeover_predicate: u32,
    pub paired_lots: u64,
    pub book_lots: u64,
}

/// Progress of a chunked job.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Progress {
    pub cursor: u64,
    pub count: u64,
    pub done: bool,
}

/// An owner's global vault balance.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultBalance {
    pub free_atoms: i128,
    pub fee_escrow_q: U256,
}

/// Vault totals: tokens held are at least `recognized_atoms * scale`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VaultTotals {
    pub recognized_atoms: i128,
    pub total_fee_escrow_q: U256,
}

/// Best prices with the size resting there; tick 0 = empty side.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Touch {
    pub bid_tick: u32,
    pub bid_lots: u128,
    pub ask_tick: u32,
    pub ask_lots: u128,
    /// False when dead orders hid the best price from this bounded scan.
    pub complete: bool,
}

/// One side of the book, best level first, counting only orders that can still fill.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BookSide {
    pub levels: Vec<LevelView>,
    /// False when the scan bound ended the list early.
    pub complete: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LevelView {
    pub tick: u32,
    pub lots: u128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrderInfo {
    pub id: u32,
    pub trader: u32,
    pub is_buy: bool,
    pub reduce_only: bool,
    pub tick: u32,
    pub lots: u64,
    pub expiry_ledger: u64,
    /// False once the order expired or a cancel-all or epoch change invalidated it: it cannot fill.
    pub current: bool,
}

/// Market scalars a client needs to follow a market.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketState {
    pub scheduled_t: u64,
    pub active: bool,
    pub phase: u32,
    pub claims_status: u32,
    pub participant_count: u64,
    pub epoch: u64,
    pub epoch_start: u64,
    pub epoch_end: u64,
    pub work: u32,
    pub cursor: u64,
    pub sweep_count: u64,
    pub market_order_epoch: u64,
    pub max_fills: u32,
    pub book_len: u32,
    pub claims_enabled: bool,
}
