use crate::Error;
use soroban_sdk::{
    contractevent, contracttype, symbol_short, Address, Bytes, BytesN, Env, IntoVal, TryFromVal,
    Val, Vec,
};

#[contracttype]
#[derive(Clone, Debug)]
pub struct Config {
    pub governance: Address,
    pub guardian: Address,
    pub token: Address,
    pub scale: i128,
    pub lister: Address,
    pub factory: Option<Address>,
    pub globals_version: u32,
    pub trust_set_count: u32,
    pub active_trust_set_id: u32,
    pub sim_mode: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct TrustSetInput {
    pub production: bool,
    pub workflow_ids: Vec<BytesN<32>>,
    pub reporters: Vec<BytesN<32>>,
    pub report_threshold: u32,
    pub runner_attestor: BytesN<32>,
    pub committee: Vec<BytesN<32>>,
    pub threshold: u32,
    pub watchdog: Address,
    pub venue: Address,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct TrustSet {
    pub cfg: TrustSetInput,
    pub created_at: u64,
    pub revoked_workflows: Vec<BytesN<32>>,
    pub revoked_reporters: Vec<BytesN<32>>,
    pub revoked_members: Vec<BytesN<32>>,
    pub attestor_revoked: bool,
    pub watchdog_revoked: bool,
}

#[contracttype]
#[derive(Clone, Debug, Default)]
pub struct Watchdog {
    pub sets: u32,
    pub last_heartbeat: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct FeedSpec {
    pub url_template: Bytes,
    pub url_param: Bytes,
    pub auth_ref: BytesN<32>,
    pub final_path: Bytes,
    pub final_value: Bytes,
    pub value_path: Bytes,
    pub value_type: u32,
    pub decimals: u32,
    pub op: u32,
    pub target: Bytes,
    pub buffer_secs: u32,
    pub l1_timeout_secs: u32,
}

#[cfg(any(not(feature = "retired-price-tests"), target_family = "wasm"))]
#[contracttype]
#[derive(Clone, Debug)]
// The Soroban wire type must carry FeedSpec directly. Box isn't an XDR type.
#[allow(clippy::large_enum_variant)]
pub enum Feed {
    None,
    Source(FeedSpec),
}
#[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
#[contracttype]
#[derive(Clone, Debug)]
// The Soroban wire type must carry FeedSpec directly. Box isn't an XDR type.
#[allow(clippy::large_enum_variant)]
pub enum Feed {
    None,
    Source(FeedSpec),
    PriceEvent(crate::PriceEvent),
}
impl Feed {
    pub(crate) fn spec(&self) -> Option<&FeedSpec> {
        match self {
            Self::None => None,
            #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
            Self::PriceEvent(_) => None,
            Self::Source(f) => Some(f),
        }
    }
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct AiConfig {
    pub model_id_hashes: Vec<BytesN<32>>,
    pub prompt_hash: BytesN<32>,
    pub calibrator_hash: BytesN<32>,
    pub category_id: BytesN<32>,
    pub high_conf_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct VenueTerms {
    pub bond_currency: Address,
    pub min_bond: u64,
    pub bond_bps: u32,
    pub liveness_l1: u64,
    pub liveness_auto: u64,
    pub liveness_reviewed: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Category {
    pub gate_hash: BytesN<32>,
    pub u95_bps: u32,
    pub sample_n: u32,
    pub validated: bool,
    pub validated_at: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Listing {
    pub market_id: BytesN<32>,
    pub question: Bytes,
    pub rules: Bytes,
    pub claim_template: Bytes,
    pub window_start: u64,
    pub window_end: u64,
    pub tau: u64,
    pub group_id: BytesN<32>,
    pub group_exclusive: bool,
    pub feed: Feed,
    pub allow_list: Vec<Bytes>,
    pub ai: AiConfig,
    pub venue: VenueTerms,
    pub l2_deadline_secs: u32,
    pub void_secs: u32,
    pub monitor: Address,
    pub oi_cap_lots: u64,
    pub dry_run_hash: BytesN<32>,
    pub ambiguity_log_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Market {
    pub listing: Listing,
    pub engine: Address,
    pub listing_hash: BytesN<32>,
    pub listed_at: u64,
    pub retry_window_secs: u32,
    pub early_ttl_secs: u32,
    pub rules_hash: BytesN<32>,
    pub spec_hash: BytesN<32>,
    pub gate_hash: BytesN<32>,
    pub source_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Group {
    pub exclusive: bool,
    pub yes_lock_holder: Option<BytesN<32>>,
    pub final_yes: Option<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum State {
    None = 0,
    EarlyCheck = 1,
    EarlyReview = 2,
    L1Pending = 3,
    L2Pending = 4,
    Review = 5,
    Open = 6,
    Proposed = 7,
    Disputed = 8,
    Voided = 9,
    Final = 10,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Path {
    None = 0,
    L1 = 1,
    L2Auto = 2,
    Reviewed = 3,
    Permissionless = 4,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum FinalizeStatus {
    NotReady = 0,
    Final = 1,
    Rejected = 2,
    Disputed = 3,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Resolution {
    pub market_id: BytesN<32>,
    pub state: State,
    pub path: Path,
    pub early_started_at: u64,
    pub early_round: u32,
    pub halted_at: u64,
    pub oi_halt_lots: u64,
    pub void_deadline: u64,
    pub trust_set_id: u32,
    pub globals_version: u32,
    pub l1_observable_from: u64,
    pub last_request_at: u64,
    pub request_count: u32,
    pub l2_started_at: u64,
    pub retry_opens_at: u64,
    pub proposed: u32,
    pub evidence_hash: BytesN<32>,
    pub evidence_uri: Bytes,
    pub value_hash: BytesN<32>,
    pub attempts: u32,
    pub rejected_mask: u32,
    pub assertion_id: Option<BytesN<32>>,
    pub bond: u64,
    pub proposer: Option<Address>,
    pub reward_atoms: u64,
    pub outcome: u32,
    pub final_reason: u32,
    pub voided: bool,
}

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Ledger {
    Assertion = 0,
    Watchdog = 1,
    Reward = 2,
}

#[contracttype]
#[derive(Clone, Debug, Default)]
pub struct Treasury {
    pub assertion: u64,
    pub watchdog: u64,
    pub reward: u64,
    pub total_committed: u64,
    pub total_outstanding: u64,
    pub open_dispute_bonds: u64,
    pub max_per_market: u64,
    pub max_open_disputes: u32,
    pub open_disputes: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Commitment {
    pub amount: u64,
    pub funded_total: u64,
    // At most one live attempt. Its predecessor is booked before a retry.
    pub outstanding: u64,
    pub released: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Dispute {
    pub market_id: BytesN<32>,
    pub bond: u64,
    pub closed: bool,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Signature {
    pub signer: BytesN<32>,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct Report {
    pub market_id: BytesN<32>,
    pub trust_set_id: u32,
    pub workflow_id: BytesN<32>,
    pub outcome: u32,
    pub observed_at: u64,
    pub value_hash: BytesN<32>,
    pub spec_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PanelResult {
    pub market_id: BytesN<32>,
    pub phase: u32,
    pub early_round: u32,
    pub attempt: u32,
    pub labels: Vec<u32>,
    pub calibrated_bps: Vec<u32>,
    pub evidence_hash: BytesN<32>,
    pub evidence_uri_hash: BytesN<32>,
    pub gate_hash: BytesN<32>,
    pub flags: u32,
    pub trust_set_id: u32,
    pub deadline: u64,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct ReviewedProposal {
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub evidence_hash: BytesN<32>,
    pub evidence_uri_hash: BytesN<32>,
    pub note_hash: BytesN<32>,
    pub attempt: u32,
    pub rejected_mask: u32,
    pub early: bool,
    pub early_round: u32,
    pub trust_set_id: u32,
    pub deadline: u64,
}

#[contracttype]
#[derive(Clone)]
pub(crate) enum Key {
    Globals(u32),
    Provider(BytesN<32>),
    AuthRef(BytesN<32>),
    Category(BytesN<32>),
    Set(u32),
    Cre(u32),
    Watchdog(Address),
    Relayer(Address),
    Market(BytesN<32>),
    Group(BytesN<32>),
    Resolution(BytesN<32>),
    Treasury,
    Commitment(BytesN<32>),
    Owed(Address),
    Dispute(Address, BytesN<32>),
    Held(Address, BytesN<32>),
    PanelSeen(BytesN<32>),
    PriceProvider(BytesN<32>),
    PriceCapture(BytesN<32>, Address),
}

#[contractevent]
pub struct StateChanged {
    #[topic]
    pub market_id: BytesN<32>,
    pub from: State,
    pub to: State,
}

pub(crate) type Id = BytesN<32>;
pub(crate) type Res<T> = Result<T, Error>;

// A market or a resolution can be read without ever reading Config.
fn renew_instance(e: &Env) -> u32 {
    let n = e.storage().max_ttl().min(6_000_000);
    e.storage().instance().extend_ttl(n / 2, n);
    n
}

pub(crate) fn get<T: TryFromVal<Env, Val>>(e: &Env, key: &Key) -> Option<T>
where
    T::Error: core::fmt::Debug,
{
    let p = e.storage().persistent();
    let v = p.get(key)?;
    let n = renew_instance(e);
    p.extend_ttl(key, n / 2, n);
    Some(v)
}

pub(crate) fn put<T: IntoVal<Env, Val>>(e: &Env, key: &Key, value: &T) {
    let p = e.storage().persistent();
    p.set(key, value);
    let n = renew_instance(e);
    p.extend_ttl(key, n / 2, n);
}

pub(crate) fn cfg(e: &Env) -> Config {
    renew_instance(e);
    e.storage()
        .instance()
        .get(&symbol_short!("config"))
        .unwrap()
}

pub(crate) fn save_cfg(e: &Env, c: &Config) {
    e.storage().instance().set(&symbol_short!("config"), c);
}
pub(crate) fn governed(e: &Env) -> Config {
    let c = cfg(e);
    c.governance.require_auth();
    c
}
pub(crate) fn zero(e: &Env) -> Id {
    Id::from_array(e, &[0; 32])
}
pub(crate) fn add(a: u64, b: u64) -> Res<u64> {
    a.checked_add(b).ok_or(Error::Overflow)
}
pub(crate) fn inc(n: u32) -> Res<u32> {
    n.checked_add(1).ok_or(Error::Overflow)
}
pub(crate) fn load_market(e: &Env, mid: &Id) -> Res<Market> {
    get(e, &Key::Market(mid.clone())).ok_or(Error::UnknownMarket)
}
pub(crate) fn load(e: &Env, mid: &Id) -> Res<Resolution> {
    get(e, &Key::Resolution(mid.clone())).ok_or(Error::UnknownMarket)
}
pub(crate) fn save(e: &Env, r: &Resolution) {
    put(e, &Key::Resolution(r.market_id.clone()), r);
}
pub(crate) fn trust(e: &Env, set: u32) -> Res<TrustSet> {
    get(e, &Key::Set(set)).ok_or(Error::BadTrustSet)
}
pub(crate) fn globals(e: &Env, version: u32) -> Res<Globals> {
    get(e, &Key::Globals(version)).ok_or(Error::BadGlobals)
}
pub(crate) fn transition(e: &Env, r: &mut Resolution, to: State) {
    StateChanged {
        market_id: r.market_id.clone(),
        from: r.state,
        to,
    }
    .publish(e);
    r.state = to;
}

// XDR has no u8 or u16. Check every such field on the way into the core.
#[contracttype]
#[derive(Clone, Debug)]
pub struct Globals {
    pub min_horizon_secs: u32,
    pub max_listing_horizon: u32,
    pub max_void_secs: u32,
    pub l2_min_secs: u32,
    pub l2_max_secs: u32,
    pub buffer_min_secs: u32,
    pub buffer_max_secs: u32,
    pub l1_timeout_min_secs: u32,
    pub l1_timeout_max_secs: u32,
    pub t_min_secs: u32,
    pub bond_bps_floor: u32,
    pub high_conf_floor_bps: u32,
    pub max_claim_bytes: u32,
    pub dvm_round_secs: u32,
    pub dvm_max_rolls: u32,
    pub review_target_secs: u32,
    pub void_slack_secs: u32,
    pub retry_window_secs: u32,
    pub early_ttl_secs: u32,
    pub min_request_interval_secs: u32,
    pub heartbeat_max_age_secs: u32,
    pub delta_pmax_bps: u32,
    pub n_min: u32,
    pub review_limit_atoms: u128,
    pub proposer_reward_atoms: u128,
}
impl Globals {
    pub(crate) fn core(&self) -> Res<eros_oracle_core::types::Globals> {
        Ok(eros_oracle_core::types::Globals {
            min_horizon_secs: self.min_horizon_secs,
            max_listing_horizon: self.max_listing_horizon,
            max_void_secs: self.max_void_secs,
            l2_min_secs: self.l2_min_secs,
            l2_max_secs: self.l2_max_secs,
            buffer_min_secs: self.buffer_min_secs,
            buffer_max_secs: self.buffer_max_secs,
            l1_timeout_min_secs: self.l1_timeout_min_secs,
            l1_timeout_max_secs: self.l1_timeout_max_secs,
            t_min_secs: self.t_min_secs,
            bond_bps_floor: self
                .bond_bps_floor
                .try_into()
                .map_err(|_| Error::BadGlobals)?,
            high_conf_floor_bps: self
                .high_conf_floor_bps
                .try_into()
                .map_err(|_| Error::BadGlobals)?,
            max_claim_bytes: self.max_claim_bytes,
            dispute_round_secs: self.dvm_round_secs,
            dispute_max_rolls: self
                .dvm_max_rolls
                .try_into()
                .map_err(|_| Error::BadGlobals)?,
            review_target_secs: self.review_target_secs,
            void_slack_secs: self.void_slack_secs,
            retry_window_secs: self.retry_window_secs,
            early_ttl_secs: self.early_ttl_secs,
            min_request_interval_secs: self.min_request_interval_secs,
            heartbeat_max_age_secs: self.heartbeat_max_age_secs,
            delta_pmax_bps: self
                .delta_pmax_bps
                .try_into()
                .map_err(|_| Error::BadGlobals)?,
            n_min: self.n_min,
            review_limit_atoms: self.review_limit_atoms,
            proposer_reward_atoms: self.proposer_reward_atoms,
        })
    }
}
