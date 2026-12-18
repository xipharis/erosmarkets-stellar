import {Address} from '@stellar/stellar-sdk';

    /**
 * Event: Voided
 */
export interface VoidedEvent {
  name: "Voided";
  data: {
    market_id: Uint8Array;
    reason?: number;
  };
}

/**
 * Event: Asserted
 */
export interface AssertedEvent {
  name: "Asserted";
  data: {
    market_id: Uint8Array;
    assertion_id: Uint8Array;
    outcome?: number;
    path?: Path;
    attempt?: number;
    bond?: bigint;
    liveness?: bigint;
    expires_at?: bigint;
    asserter?: string;
  };
}

/**
 * Event: Disputed
 */
export interface DisputedEvent {
  name: "Disputed";
  data: {
    market_id: Uint8Array;
    assertion_id: Uint8Array;
  };
}

/**
 * Event: Finalized
 */
export interface FinalizedEvent {
  name: "Finalized";
  data: {
    market_id: Uint8Array;
    outcome?: number;
    reason?: number;
  };
}

/**
 * Event: GroupLock
 */
export interface GroupLockEvent {
  name: "GroupLock";
  data: {
    group_id: Uint8Array;
    market_id: Uint8Array;
    locked?: boolean;
  };
}

/**
 * Event: GroupConflict
 */
export interface GroupConflictEvent {
  name: "GroupConflict";
  data: {
    group_id: Uint8Array;
    market_id: Uint8Array;
  };
}

/**
 * Event: AssertionRejected
 */
export interface AssertionRejectedEvent {
  name: "AssertionRejected";
  data: {
    market_id: Uint8Array;
    assertion_id: Uint8Array;
    outcome?: number;
    rejected_mask?: number;
    retry_opens_at?: bigint;
  };
}

/**
 * Error Enum: Error
 */
export const Error = {
  1 : { message: "BadArgument" },
  2 : { message: "BadDecimals" },
  3 : { message: "Overflow" },
  4 : { message: "Unauthorized" },
  5 : { message: "UnknownMarket" },
  6 : { message: "DuplicateMarket" },
  7 : { message: "NoFactory" },
  8 : { message: "NoActiveTrustSet" },
  9 : { message: "BadGlobals" },
  10 : { message: "GroupMismatch" },
  11 : { message: "BadTimes" },
  12 : { message: "BadFeed" },
  13 : { message: "BadAllowList" },
  14 : { message: "BadAiConfig" },
  15 : { message: "BadVenueConfig" },
  16 : { message: "BadTrustSet" },
  17 : { message: "NotCommitteeMember" },
  18 : { message: "NotEnoughSignatures" },
  19 : { message: "SignersNotSorted" },
  20 : { message: "SignatureExpired" },
  21 : { message: "BadPayload" },
  22 : { message: "GateClosed" },
  23 : { message: "OutcomeNotAllowed" },
  24 : { message: "GroupYesTaken" },
  25 : { message: "WrongState" },
  26 : { message: "TooEarly" },
  27 : { message: "EngineCallFailed" },
  28 : { message: "NoFeed" },
  29 : { message: "MaxAttempts" },
  30 : { message: "ExpiryAfterVoidDeadline" },
  31 : { message: "TreasuryShort" },
  32 : { message: "PerMarketCapExceeded" },
  33 : { message: "NoLiveAssertion" },
  34 : { message: "TooManyOpenDisputes" },
  35 : { message: "InsufficientLedger" },
  36 : { message: "BelowCommitments" },
  37 : { message: "SimModeOff" },
  38 : { message: "ProductionSetRequired" },
  39 : { message: "BadReport" },
  40 : { message: "WrongWorkflow" },
  41 : { message: "NotReporter" },
  42 : { message: "BadSignature" },
  43 : { message: "InexactTransfer" },
  44 : { message: "VenueMismatch" },
  45 : { message: "UnknownGroup" },
  46 : { message: "AboveFaucetCap" },
  47 : { message: "AlreadySubmitted" }
}

/**
 * Event: CreBound
 */
export interface CreBoundEvent {
  name: "CreBound";
  data: {
    set_id: number;
    metadata_suffix?: Uint8Array;
  };
}

/**
 * Union: Feed
 */
 export type Feed =
  { tag: "None"; values: void } |
  { tag: "Source"; values: readonly [FeedSpec] };

/**
 * Enum: Path
 */
export enum Path {
  /**
   * Enum Case: None
   */
  None = 0,
  /**
   * Enum Case: L1
   */
  L1 = 1,
  /**
   * Enum Case: L2Auto
   */
  L2Auto = 2,
  /**
   * Enum Case: Reviewed
   */
  Reviewed = 3,
  /**
   * Enum Case: Permissionless
   */
  Permissionless = 4
}

/**
 * Struct: Group
 */
export interface Group {
  exclusive: boolean;
  final_yes: Uint8Array | null;
  yes_lock_holder: Uint8Array | null;
}

/**
 * Enum: State
 */
export enum State {
  /**
   * Enum Case: None
   */
  None = 0,
  /**
   * Enum Case: EarlyCheck
   */
  EarlyCheck = 1,
  /**
   * Enum Case: EarlyReview
   */
  EarlyReview = 2,
  /**
   * Enum Case: L1Pending
   */
  L1Pending = 3,
  /**
   * Enum Case: L2Pending
   */
  L2Pending = 4,
  /**
   * Enum Case: Review
   */
  Review = 5,
  /**
   * Enum Case: Open
   */
  Open = 6,
  /**
   * Enum Case: Proposed
   */
  Proposed = 7,
  /**
   * Enum Case: Disputed
   */
  Disputed = 8,
  /**
   * Enum Case: Voided
   */
  Voided = 9,
  /**
   * Enum Case: Final
   */
  Final = 10
}

/**
 * Struct: Config
 */
export interface Config {
  active_trust_set_id: number;
  factory: string | null;
  globals_version: number;
  governance: string;
  guardian: string;
  lister: string;
  scale: bigint;
  sim_mode: boolean;
  token: string;
  trust_set_count: number;
}

/**
 * Enum: Ledger
 */
export enum Ledger {
  /**
   * Enum Case: Assertion
   */
  Assertion = 0,
  /**
   * Enum Case: Watchdog
   */
  Watchdog = 1,
  /**
   * Enum Case: Reward
   */
  Reward = 2
}

/**
 * Struct: Market
 */
export interface Market {
  early_ttl_secs: number;
  engine: string;
  gate_hash: Uint8Array;
  listed_at: bigint;
  listing: Listing;
  listing_hash: Uint8Array;
  retry_window_secs: number;
  rules_hash: Uint8Array;
  source_hash: Uint8Array;
  spec_hash: Uint8Array;
}

/**
 * Struct: Report
 */
export interface Report {
  market_id: Uint8Array;
  observed_at: bigint;
  outcome: number;
  spec_hash: Uint8Array;
  trust_set_id: number;
  value_hash: Uint8Array;
  workflow_id: Uint8Array;
}

/**
 * Struct: Globals
 */
export interface Globals {
  bond_bps_floor: number;
  buffer_max_secs: number;
  buffer_min_secs: number;
  delta_pmax_bps: number;
  dvm_max_rolls: number;
  dvm_round_secs: number;
  early_ttl_secs: number;
  heartbeat_max_age_secs: number;
  high_conf_floor_bps: number;
  l1_timeout_max_secs: number;
  l1_timeout_min_secs: number;
  l2_max_secs: number;
  l2_min_secs: number;
  max_claim_bytes: number;
  max_listing_horizon: number;
  max_void_secs: number;
  min_horizon_secs: number;
  min_request_interval_secs: number;
  n_min: number;
  proposer_reward_atoms: bigint;
  retry_window_secs: number;
  review_limit_atoms: bigint;
  review_target_secs: number;
  t_min_secs: number;
  void_slack_secs: number;
}

/**
 * Struct: Listing
 */
export interface Listing {
  ai: AiConfig;
  allow_list: Array<Uint8Array>;
  ambiguity_log_hash: Uint8Array;
  claim_template: Uint8Array;
  dry_run_hash: Uint8Array;
  feed: Feed;
  group_exclusive: boolean;
  group_id: Uint8Array;
  l2_deadline_secs: number;
  market_id: Uint8Array;
  monitor: string;
  oi_cap_lots: bigint;
  question: Uint8Array;
  rules: Uint8Array;
  tau: bigint;
  venue: VenueTerms;
  void_secs: number;
  window_end: bigint;
  window_start: bigint;
}

/**
 * Struct: AiConfig
 */
export interface AiConfig {
  calibrator_hash: Uint8Array;
  category_id: Uint8Array;
  high_conf_bps: number;
  model_id_hashes: Array<Uint8Array>;
  prompt_hash: Uint8Array;
}

/**
 * Struct: Category
 */
export interface Category {
  gate_hash: Uint8Array;
  sample_n: number;
  u95_bps: number;
  validated: boolean;
  validated_at: bigint;
}

/**
 * Struct: FeedSpec
 */
export interface FeedSpec {
  auth_ref: Uint8Array;
  buffer_secs: number;
  decimals: number;
  final_path: Uint8Array;
  final_value: Uint8Array;
  l1_timeout_secs: number;
  op: number;
  target: Uint8Array;
  url_param: Uint8Array;
  url_template: Uint8Array;
  value_path: Uint8Array;
  value_type: number;
}

/**
 * Struct: Treasury
 */
export interface Treasury {
  assertion: bigint;
  max_open_disputes: number;
  max_per_market: bigint;
  open_dispute_bonds: bigint;
  open_disputes: number;
  reward: bigint;
  total_committed: bigint;
  total_outstanding: bigint;
  watchdog: bigint;
}

/**
 * Struct: TrustSet
 */
export interface TrustSet {
  attestor_revoked: boolean;
  cfg: TrustSetInput;
  created_at: bigint;
  revoked_members: Array<Uint8Array>;
  revoked_reporters: Array<Uint8Array>;
  revoked_workflows: Array<Uint8Array>;
  watchdog_revoked: boolean;
}

/**
 * Struct: Watchdog
 */
export interface Watchdog {
  last_heartbeat: bigint;
  sets: number;
}

/**
 * Struct: Signature
 */
export interface Signature {
  signature: Uint8Array;
  signer: Uint8Array;
}

/**
 * Struct: Commitment
 */
export interface Commitment {
  amount: bigint;
  funded_total: bigint;
  outstanding: bigint;
  released: boolean;
}

/**
 * Struct: Resolution
 */
export interface Resolution {
  assertion_id: Uint8Array | null;
  attempts: number;
  bond: bigint;
  early_round: number;
  early_started_at: bigint;
  evidence_hash: Uint8Array;
  evidence_uri: Uint8Array;
  final_reason: number;
  globals_version: number;
  halted_at: bigint;
  l1_observable_from: bigint;
  l2_started_at: bigint;
  last_request_at: bigint;
  market_id: Uint8Array;
  oi_halt_lots: bigint;
  outcome: number;
  path: Path;
  proposed: number;
  proposer: string | null;
  rejected_mask: number;
  request_count: number;
  retry_opens_at: bigint;
  reward_atoms: bigint;
  state: State;
  trust_set_id: number;
  value_hash: Uint8Array;
  void_deadline: bigint;
  voided: boolean;
}

/**
 * Struct: VenueTerms
 */
export interface VenueTerms {
  bond_bps: number;
  bond_currency: string;
  liveness_auto: bigint;
  liveness_l1: bigint;
  liveness_reviewed: bigint;
  min_bond: bigint;
}

/**
 * Struct: PanelResult
 */
export interface PanelResult {
  attempt: number;
  calibrated_bps: Array<number>;
  deadline: bigint;
  early_round: number;
  evidence_hash: Uint8Array;
  evidence_uri_hash: Uint8Array;
  flags: number;
  gate_hash: Uint8Array;
  labels: Array<number>;
  market_id: Uint8Array;
  phase: number;
  trust_set_id: number;
}

/**
 * Event: StateChanged
 */
export interface StateChangedEvent {
  name: "StateChanged";
  data: {
    market_id: Uint8Array;
    from?: State;
    to?: State;
  };
}

/**
 * Struct: TrustSetInput
 */
export interface TrustSetInput {
  committee: Array<Uint8Array>;
  production: boolean;
  report_threshold: number;
  reporters: Array<Uint8Array>;
  runner_attestor: Uint8Array;
  threshold: number;
  venue: string;
  watchdog: string;
  workflow_ids: Array<Uint8Array>;
}

/**
 * Enum: FinalizeStatus
 */
export enum FinalizeStatus {
  /**
   * Enum Case: NotReady
   */
  NotReady = 0,
  /**
   * Enum Case: Final
   */
  Final = 1,
  /**
   * Enum Case: Rejected
   */
  Rejected = 2,
  /**
   * Enum Case: Disputed
   */
  Disputed = 3
}

/**
 * Struct: ReviewedProposal
 */
export interface ReviewedProposal {
  attempt: number;
  deadline: bigint;
  early: boolean;
  early_round: number;
  evidence_hash: Uint8Array;
  evidence_uri_hash: Uint8Array;
  market_id: Uint8Array;
  note_hash: Uint8Array;
  outcome: number;
  rejected_mask: number;
  trust_set_id: number;
}

/**
 * Event: SimRelayerSet
 */
export interface SimRelayerSetEvent {
  name: "SimRelayerSet";
  data: {
    relayer: string;
    allowed?: boolean;
  };
}

/**
 * Event: TrustSetCreated
 */
export interface TrustSetCreatedEvent {
  name: "TrustSetCreated";
  data: {
    set_id: number;
    production?: boolean;
  };
}

/**
 * Event: TrustSetRevoked
 */
export interface TrustSetRevokedEvent {
  name: "TrustSetRevoked";
  data: {
    set_id: number;
    role: string;
    key?: Uint8Array | null;
  };
}

/**
 * Event: ProductionLocked
 */
export interface ProductionLockedEvent {
  name: "ProductionLocked";
  data: {
    set_id?: number;
  };
}

/**
 * Event: TrustSetActivated
 */
export interface TrustSetActivatedEvent {
  name: "TrustSetActivated";
  data: {
    set_id: number;
  };
}

/**
 * Event: WatchdogHeartbeat
 */
export interface WatchdogHeartbeatEvent {
  name: "WatchdogHeartbeat";
  data: {
    watchdog: string;
    at?: bigint;
  };
}

/**
 * Event: RoleSet
 */
export interface RoleSetEvent {
  name: "RoleSet";
  data: {
    role: string;
    address?: string;
  };
}

/**
 * Event: AuthRefSet
 */
export interface AuthRefSetEvent {
  name: "AuthRefSet";
  data: {
    auth_ref: Uint8Array;
    known?: boolean;
  };
}

/**
 * Event: GlobalsSet
 */
export interface GlobalsSetEvent {
  name: "GlobalsSet";
  data: {
    version: number;
    hash?: Uint8Array;
  };
}

/**
 * Event: CategorySet
 */
export interface CategorySetEvent {
  name: "CategorySet";
  data: {
    category_id: Uint8Array;
    category?: Category;
  };
}

/**
 * Event: ProviderSet
 */
export interface ProviderSetEvent {
  name: "ProviderSet";
  data: {
    host?: Uint8Array;
    allowed?: boolean;
  };
}

/**
 * Event: MarketListed
 */
export interface MarketListedEvent {
  name: "MarketListed";
  data: {
    market_id: Uint8Array;
    engine?: string;
    tau?: bigint;
    has_feed?: boolean;
    group_id?: Uint8Array;
    rules_hash?: Uint8Array;
    spec_hash?: Uint8Array;
    gate_hash?: Uint8Array;
    listing_hash?: Uint8Array;
    text_hash?: Uint8Array;
    venue_config_hash?: Uint8Array;
    dry_run_hash?: Uint8Array;
    ambiguity_log_hash?: Uint8Array;
    bond_at_cap?: bigint;
  };
}

/**
 * Event: Skimmed
 */
export interface SkimmedEvent {
  name: "Skimmed";
  data: {
    amount?: bigint;
  };
}

/**
 * Event: Deposited
 */
export interface DepositedEvent {
  name: "Deposited";
  data: {
    ledger: Ledger;
    from: string;
    amount?: bigint;
  };
}

/**
 * Event: LimitsSet
 */
export interface LimitsSetEvent {
  name: "LimitsSet";
  data: {
    max_per_market?: bigint;
    max_open_disputes?: number;
  };
}

/**
 * Event: Withdrawn
 */
export interface WithdrawnEvent {
  name: "Withdrawn";
  data: {
    ledger: Ledger;
    to: string;
    amount?: bigint;
  };
}

/**
 * Event: BondBooked
 */
export interface BondBookedEvent {
  name: "BondBooked";
  data: {
    market_id: Uint8Array;
    attempt?: number;
    amount?: bigint;
    /**
     * 0 returned, 1 lost, 2 stuck at void, 3 winner payment held.
     */
    how?: number;
  };
}

/**
 * Event: RewardPaid
 */
export interface RewardPaidEvent {
  name: "RewardPaid";
  data: {
    market_id: Uint8Array;
    proposer?: string;
    amount?: bigint;
    owed?: boolean;
  };
}

/**
 * Event: OwedClaimed
 */
export interface OwedClaimedEvent {
  name: "OwedClaimed";
  data: {
    proposer: string;
    amount?: bigint;
  };
}

/**
 * Event: BondRecovered
 */
export interface BondRecoveredEvent {
  name: "BondRecovered";
  data: {
    assertion_id: Uint8Array;
    credited?: bigint;
  };
}

/**
 * Event: DisputeClosed
 */
export interface DisputeClosedEvent {
  name: "DisputeClosed";
  data: {
    assertion_id: Uint8Array;
    bond?: bigint;
  };
}

/**
 * Event: DisputeFunded
 */
export interface DisputeFundedEvent {
  name: "DisputeFunded";
  data: {
    market_id: Uint8Array;
    assertion_id: Uint8Array;
    bond?: bigint;
  };
}

/**
 * Event: ListingReleased
 */
export interface ListingReleasedEvent {
  name: "ListingReleased";
  data: {
    market_id: Uint8Array;
    amount?: bigint;
  };
}

/**
 * Event: HaltRecorded
 */
export interface HaltRecordedEvent {
  name: "HaltRecorded";
  data: {
    market_id: Uint8Array;
    economic_halt_at?: bigint;
    oi_halt_lots?: bigint;
    void_deadline?: bigint;
    trust_set_id?: number;
    globals_version?: number;
    early?: boolean;
  };
}

/**
 * Event: EarlyCheckCleared
 */
export interface EarlyCheckClearedEvent {
  name: "EarlyCheckCleared";
  data: {
    market_id: Uint8Array;
    expired?: boolean;
  };
}

/**
 * Event: EarlyCheckRequested
 */
export interface EarlyCheckRequestedEvent {
  name: "EarlyCheckRequested";
  data: {
    market_id: Uint8Array;
    at?: bigint;
    round?: number;
  };
}

/**
 * Event: ResolutionRequested
 */
export interface ResolutionRequestedEvent {
  name: "ResolutionRequested";
  data: {
    market_id: Uint8Array;
    requested_at?: bigint;
    request_count?: number;
  };
}

/**
 * Event: ProposedL1
 */
export interface ProposedL1Event {
  name: "ProposedL1";
  data: {
    market_id: Uint8Array;
    workflow_id?: Uint8Array;
    outcome?: number;
    observed_at?: bigint;
    value_hash?: Uint8Array;
  };
}

/**
 * Event: ProposalRecorded
 */
export interface ProposalRecordedEvent {
  name: "ProposalRecorded";
  data: {
    market_id: Uint8Array;
    outcome?: number;
    path?: Path;
    attempt?: number;
    evidence_hash?: Uint8Array;
    evidence_uri?: Uint8Array;
  };
}

/**
 * Event: PanelResultAccepted
 */
export interface PanelResultAcceptedEvent {
  name: "PanelResultAccepted";
  data: {
    market_id: Uint8Array;
    phase?: number;
    labels?: Array<number>;
    calibrated_bps?: Array<number>;
    evidence_hash?: Uint8Array;
    evidence_uri?: Uint8Array;
    routed_to?: State;
    not_yet?: boolean;
  };
}

/**
 * `IMarketConfig.Listing`, field for field.
 */
export interface EngineListing {
  bootstrap_band_wad: bigint;
  capture_grace_secs: bigint;
  deployment_cap_x: bigint;
  depth_n_lots: bigint;
  fallback_listed: boolean;
  fallback_price_wad: bigint;
  funding_enabled: boolean;
  governance: string;
  index_rules_hash: Uint8Array;
  /**
   * ed25519 public key that signs index observations.
   */
  index_signer: Uint8Array;
  index_source_id: Uint8Array;
  listed_at: bigint;
  market_id: Uint8Array;
  max_liq_lots_per_ledger: bigint;
  max_order_lots: bigint;
  max_spread_wad: bigint;
  max_traders: number;
  min_order_lots: bigint;
  monitor: string;
  /**
   * The contract allowed to create markets (the oracle).
   */
  registry: string;
  /**
   * The contract allowed to halt and settle (the oracle).
   */
  resolution_authority: string;
  rules_hash: Uint8Array;
  scheduled_t: bigint;
  source_hash: Uint8Array;
  template: number;
  /**
   * The collateral token (a SEP-41 contract).
   */
  token: string;
  void_secs: bigint;
}

/**
 * Registry data checked before an outcome vault starts issuing complete sets.
 */
export interface OutcomeBinding {
  listing_hash: Uint8Array;
  market_id: Uint8Array;
  rules_hash: Uint8Array;
  scheduled_t: bigint;
  target: string;
  token: string;
}
    export type ContractEvent = VoidedEvent | AssertedEvent | DisputedEvent | FinalizedEvent | GroupLockEvent | GroupConflictEvent | AssertionRejectedEvent | CreBoundEvent | StateChangedEvent | SimRelayerSetEvent | TrustSetCreatedEvent | TrustSetRevokedEvent | ProductionLockedEvent | TrustSetActivatedEvent | WatchdogHeartbeatEvent | RoleSetEvent | AuthRefSetEvent | GlobalsSetEvent | CategorySetEvent | ProviderSetEvent | MarketListedEvent | SkimmedEvent | DepositedEvent | LimitsSetEvent | WithdrawnEvent | BondBookedEvent | RewardPaidEvent | OwedClaimedEvent | BondRecoveredEvent | DisputeClosedEvent | DisputeFundedEvent | ListingReleasedEvent | HaltRecordedEvent | EarlyCheckClearedEvent | EarlyCheckRequestedEvent | ResolutionRequestedEvent | ProposedL1Event | ProposalRecordedEvent | PanelResultAcceptedEvent;
export type Error = { message: string };
