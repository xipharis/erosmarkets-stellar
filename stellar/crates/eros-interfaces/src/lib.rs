//! Cross-contract interfaces of the Eros contracts on Stellar. The registry/oracle contract lists
//! and resolves markets through [`ResolvableMarket`]; both the leveraged engine (`eros-engine`)
//! and the fully backed spot market (`eros-native`) implement it. The oracle asserts outcomes
//! through [`AssertionVenue`], which `eros-venue` implements.
//!
//! Units: every `atoms` value is a USDC atom at SIX decimals, the unit the economics are defined
//! in. A Stellar asset has seven decimals, so a contract multiplies by `10^(decimals - 6)` only
//! at the token transfer (ST-03).
#![no_std]

use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env, U256};

/// `IMarketConfig.Listing`, field for field.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EngineListing {
    pub market_id: BytesN<32>,
    /// The collateral token (a SEP-41 contract).
    pub token: Address,
    /// The contract allowed to create markets (the oracle).
    pub registry: Address,
    /// The contract allowed to halt and settle (the oracle).
    pub resolution_authority: Address,
    pub monitor: Address,
    pub governance: Address,
    pub source_hash: BytesN<32>,
    pub rules_hash: BytesN<32>,
    pub index_source_id: BytesN<32>,
    /// ed25519 public key that signs index observations.
    pub index_signer: BytesN<32>,
    pub index_rules_hash: BytesN<32>,
    pub scheduled_t: u64,
    pub listed_at: u64,
    pub capture_grace_secs: u64,
    pub void_secs: u64,
    pub min_order_lots: u64,
    pub max_order_lots: u64,
    pub max_liq_lots_per_ledger: u64,
    pub fallback_price_wad: U256,
    pub deployment_cap_x: U256,
    pub depth_n_lots: U256,
    pub max_spread_wad: U256,
    pub bootstrap_band_wad: U256,
    pub max_traders: u32,
    pub fallback_listed: bool,
    pub template: u32,
    pub funding_enabled: bool,
}

/// What a halt froze.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HaltInfo {
    pub halted: bool,
    /// The economic halt time (unix seconds).
    pub economic_halt_at: u64,
    /// Open interest at the halt, in lots.
    pub oi_halt_lots: u64,
}

/// A market the oracle can list and resolve. Calls marked (registry) or (authority) require the
/// authorization of the address bound at initialization; a direct contract caller satisfies it.
#[contractclient(name = "ResolvableMarketClient")]
pub trait ResolvableMarket {
    /// (registry) Create the market and make it live. Fails when `listing_hash` is not the hash
    /// this contract computes, or when the id already exists.
    fn create_market(env: Env, listing: EngineListing, listing_hash: BytesN<32>);
    /// The hash `create_market` expects.
    fn listing_hash(env: Env, listing: EngineListing) -> BytesN<32>;
    /// (authority) Freeze the market; idempotent. Returns the frozen snapshot header.
    fn halt(env: Env, market_id: BytesN<32>) -> HaltInfo;
    /// (authority) Settle binary: `y = 1` YES, `y = 0` NO. True when newly accepted.
    fn settle(env: Env, market_id: BytesN<32>, y: u32) -> bool;
    /// (authority) Settle INVALID. True when newly accepted.
    fn settle_invalid(env: Env, market_id: BytesN<32>) -> bool;
    /// Whether the monitor has the market in reduce-only (always false for spot).
    fn monitor_restricted(env: Env, market_id: BytesN<32>) -> bool;
}

/// The state of one assertion.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AssertionView {
    pub market_id: BytesN<32>,
    pub asserter: Address,
    /// Null until disputed.
    pub disputer: Option<Address>,
    pub bond: u64,
    pub expires_at: u64,
    pub resolved: bool,
    pub settled: bool,
    /// Meaningful once resolved or settled.
    pub truthful: bool,
    /// Six-decimal atoms held in escrow pending a successful transfer.
    pub unpaid: u128,
    pub claim_hash: BytesN<32>,
}

/// The Eros-native optimistic assertion venue (bond, liveness, dispute, arbiter).
#[contractclient(name = "AssertionVenueClient")]
pub trait AssertionVenue {
    /// None for the legacy arbiter. Configured adapters fail closed if a window is missing.
    fn tholos_for(env: Env, liveness_secs: u64) -> Option<Address>;
    /// The upstream venue and assertion id. Only present for Tholos-backed claims.
    fn tholos_case(env: Env, assertion_id: BytesN<32>) -> Option<(Address, u64)>;
    /// True only after returning the asserter's own principal on a stalled dispute.
    fn assertion_refunded(env: Env, assertion_id: BytesN<32>) -> bool;
    /// Return both fields together for a single atomic preflight.
    fn bond_terms(env: Env, liveness_secs: u64) -> (u64, Option<Address>);
    fn minimum_bond(env: Env) -> u64;
    fn bond_currency(env: Env) -> Address;
    /// The signed payer and nonce scope the assertion id to this market.
    fn assert_outcome(
        env: Env,
        market_id: BytesN<32>,
        asserter: Address,
        nonce: u64,
        claim: Bytes,
        liveness_secs: u64,
        bond: u64,
    ) -> BytesN<32>;
    /// `disputer` authorizes and matches the bond while the assertion is live.
    fn dispute(env: Env, assertion_id: BytesN<32>, disputer: Address);
    /// The treasury pays both sides. The watchdog separately authorizes the Tholos challenge.
    fn dispute_funded(env: Env, assertion_id: BytesN<32>, payer: Address, watchdog: Address);
    fn arbiter_resolve(env: Env, assertion_id: BytesN<32>, truthful: bool);
    /// True only when newly settled. Read status_of for the actual verdict.
    fn try_settle(env: Env, assertion_id: BytesN<32>) -> bool;
    /// Only the winner may retry a held payment, to its original address.
    fn claim_unpaid(env: Env, assertion_id: BytesN<32>);
    fn status_of(env: Env, assertion_id: BytesN<32>) -> AssertionView;
    fn market_of(env: Env, assertion_id: BytesN<32>) -> BytesN<32>;
    fn claim_of(env: Env, assertion_id: BytesN<32>) -> Bytes;
}

/// Registry data checked before an outcome vault starts issuing complete sets.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutcomeBinding {
    pub market_id: BytesN<32>,
    pub target: Address,
    pub token: Address,
    pub rules_hash: BytesN<32>,
    pub scheduled_t: u64,
    pub listing_hash: BytesN<32>,
}

#[contractclient(name = "OutcomeRegistryClient")]
pub trait OutcomeRegistry {
    fn outcome_binding(env: Env, market_id: BytesN<32>) -> OutcomeBinding;
}

/// FinalOutcome codes here are the engine's (0 unset, 1 NO, 2 YES, 3 INVALID).
/// An INVALID outcome may be final before the target captures its price.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutcomeState {
    pub halted: bool,
    pub final_outcome: u32,
    pub invalid_price_wad: Option<U256>,
    pub snapshot_id: BytesN<32>,
}

#[contractclient(name = "OutcomeSourceClient")]
pub trait OutcomeSource {
    fn outcome_state(env: Env, market_id: BytesN<32>) -> OutcomeState;
}
