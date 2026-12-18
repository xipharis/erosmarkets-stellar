

    /**
 * Struct: Screen
 */
export interface Screen {
  /**
   * The viewer's free vault balance; 0 without a viewer.
   */
  free_atoms: bigint;
  ledger: number;
  risk: MarketRiskView;
  settlement: SettlementView;
  state: MarketState;
  terms: MarketTerms;
  time: bigint;
  /**
   * The viewer's account; empty without a viewer or before its first allocation. (A list because
   * the SDK cannot encode an optional struct.)
   */
  trader: Array<TraderScreen>;
}

/**
 * Orders at the front of one side that can no longer fill: how many, and the last one's price.
 * A position's health at one hypothetical mark. `status` is the number `account_risk` uses.
 */
export interface HealthAt {
  im_q: bigint;
  mark_equity_q: bigint;
  mm_q: bigint;
  status: number;
  tick: number;
}

/**
 * Struct: DeadOrders
 */
export interface DeadOrders {
  count: number;
  tick: number;
}

/**
 * Listing terms and accounting totals that the risk and settlement views do not carry.
 */
export interface MarketTerms {
  deployment_cap_x: bigint;
  epoch_rate: bigint;
  epoch_stopped: boolean;
  funding_enabled: boolean;
  halted: boolean;
  long_cap_x: bigint;
  max_order_lots: bigint;
  max_traders: number;
  min_order_lots: bigint;
  oi_lots: bigint;
  profile_version: bigint;
  reserve_cap_base_q: bigint;
  reserve_cash_q: bigint;
  reserve_lots: bigint;
  short_cap_x: bigint;
  slack0_q: bigint;
  slack1_q: bigint;
  template: number;
}

/**
 * A registered trader's account.
 */
export interface TraderScreen {
  /**
   * What `claim` would pay now; 0 until claims open.
   */
  claimable_atoms: bigint;
  claimed: boolean;
  id: number;
  /**
   * Counts every change of the position, so a client can prove its trade history is complete.
   */
  position_version: bigint;
  preview: AccountPreview;
  release_max_atoms: bigint;
  /**
   * Bounds of what `release` would pay out now; equal when known exactly. `releasable` narrows
   * them, which costs too much to finish here.
   */
  release_min_atoms: bigint;
  risk: AccountRiskView;
}

/**
 * Locked, nontransferable shares of one market's reserve.
 */
export interface ReservePosition {
  holders: bigint;
  /**
   * When the seven-day redemption notice started; 0 without one.
   */
  notice_at: bigint;
  noticed_shares: bigint;
  prepared_atoms: bigint;
  redeemable_shares: bigint;
  shares: bigint;
  total_shares: bigint;
}

/**
 * Best prices with the size resting there; tick 0 = empty side.
 */
export interface Touch {
  ask_lots: bigint;
  ask_tick: number;
  bid_lots: bigint;
  bid_tick: number;
  /**
   * False when dead orders hid the best price from this bounded scan.
   */
  complete: boolean;
}

/**
 * One side of the book, best level first, counting only orders that can still fill.
 */
export interface BookSide {
  /**
   * False when the scan bound ended the list early.
   */
  complete: boolean;
  levels: Array<LevelView>;
}

/**
 * Struct: LevelView
 */
export interface LevelView {
  lots: bigint;
  tick: number;
}

/**
 * Struct: OrderInfo
 */
export interface OrderInfo {
  /**
   * False once the order expired or a cancel-all or epoch change invalidated it: it cannot fill.
   */
  current: boolean;
  expiry_ledger: bigint;
  id: number;
  is_buy: boolean;
  lots: bigint;
  reduce_only: boolean;
  tick: number;
  trader: number;
}

/**
 * Market scalars a client needs to follow a market.
 */
export interface MarketState {
  active: boolean;
  book_len: number;
  claims_enabled: boolean;
  claims_status: number;
  cursor: bigint;
  epoch: bigint;
  epoch_end: bigint;
  epoch_start: bigint;
  market_order_epoch: bigint;
  max_fills: number;
  participant_count: bigint;
  phase: number;
  scheduled_t: bigint;
  sweep_count: bigint;
  work: number;
}

/**
 * `eros_math::pricing::Twap`; enums are their numeric codes.
 */
export interface Twap {
  available: boolean;
  covered_secs: bigint;
  integral: bigint;
  twap_wad: bigint;
}

/**
 * `eros_math::admission::OrderSums`; enums are their numeric codes.
 */
export interface OrderSums {
  ask_lots: bigint;
  ask_value_q: bigint;
  bid_lots: bigint;
  bid_value_q: bigint;
  fee_cap_q: bigint;
  max_bid_tick: number;
  min_ask_tick: number;
}

/**
 * The contract's own errors, then every engine, book and math error name.
 */
export const EngineError = {
  1 : { message: "Unauthorized" },
  2 : { message: "InvalidDependency" },
  3 : { message: "InvalidListing" },
  4 : { message: "MarketExists" },
  5 : { message: "ListingHashMismatch" },
  6 : { message: "UnknownMarket" },
  7 : { message: "AddressConflict" },
  8 : { message: "BadToken" },
  9 : { message: "BadArgument" },
  10 : { message: "InvalidBounds" },
  11 : { message: "StaleSnapshot" },
  12 : { message: "InvalidProgress" },
  13 : { message: "EventsTooLarge" },
  100 : { message: "BadState" },
  101 : { message: "BadUnits" },
  102 : { message: "Coverage" },
  103 : { message: "Rejected" },
  104 : { message: "Stale" },
  105 : { message: "Locked" },
  106 : { message: "TransferFailed" },
  107 : { message: "WrongMarket" },
  108 : { message: "UnknownSource" },
  109 : { message: "SourceAlreadyConfigured" },
  110 : { message: "BadSignature" },
  111 : { message: "DuplicateOrOldSequence" },
  112 : { message: "BackwardsObservation" },
  113 : { message: "FutureTimestamp" },
  114 : { message: "BadTimestampOrder" },
  115 : { message: "BadPrice" },
  116 : { message: "NonMonotoneSample" },
  117 : { message: "OutsideBootstrapBand" },
  118 : { message: "PricingActivationUnavailable" },
  119 : { message: "AlreadyInitialized" },
  120 : { message: "BadListing" },
  121 : { message: "RiskUnauthorized" },
  122 : { message: "ProfileHashMismatch" },
  123 : { message: "ProfileListingMismatch" },
  124 : { message: "ProfileHazardBounds" },
  125 : { message: "HazardDecrease" },
  126 : { message: "InvalidCalibratedProfile" },
  127 : { message: "UnknownTrader" },
  128 : { message: "StaleEpochMutation" },
  129 : { message: "ReserveSeedRequired" },
  130 : { message: "ForcedReductionNotUserSelectable" },
  131 : { message: "TooManySteps" },
  132 : { message: "SnapshotMismatch" },
  133 : { message: "RestRejected" },
  134 : { message: "UnexpectedCoverageFailure" },
  135 : { message: "BadProposal" },
  136 : { message: "NotSizeDown" },
  137 : { message: "FloorNotActive" },
  138 : { message: "BadWorkBudget" },
  139 : { message: "ScheduledHaltNotYet" },
  140 : { message: "NotHalted" },
  141 : { message: "OutcomeOrPricePending" },
  142 : { message: "PreparationIncomplete" },
  143 : { message: "BadChunk" },
  144 : { message: "ConversionDisabled" },
  145 : { message: "ConversionNotEligible" },
  146 : { message: "CashClaimsClosedByConversion" },
  147 : { message: "UnsafeInitialConfiguration" },
  148 : { message: "InvalidDeploymentDependency" },
  149 : { message: "SameBlockBookSample" },
  150 : { message: "Arith" },
  151 : { message: "NoMarket" },
  152 : { message: "NotLive" },
  153 : { message: "NotOwner" },
  154 : { message: "BookFull" },
  155 : { message: "BadTick" },
  156 : { message: "BadSize" },
  157 : { message: "BadMaxFills" },
  158 : { message: "PostOnlyCrosses" },
  159 : { message: "BadExpiry" },
  160 : { message: "BatchActionLimit" },
  161 : { message: "BatchStepLimit" },
  162 : { message: "Domain" },
  163 : { message: "Bounds" },
  164 : { message: "PriceNotInterior" },
  165 : { message: "Unsorted" },
  166 : { message: "ReservationUnderflow" },
  167 : { message: "ZeroWorkBudget" },
  168 : { message: "BadOutcome" },
  169 : { message: "ConflictingFinalOutcome" },
  170 : { message: "InvalidBinaryOutcome" },
  171 : { message: "OutcomeNotFinal" }
}

/**
 * `eros_risk::previews::OrderPreview`; enums are their numeric codes.
 */
export interface OrderPreview {
  accepted_cap_lots: bigint;
  d0_after_q: bigint;
  d1_after_q: bigint;
  e_min_q: bigint;
  fee_cap_q: bigint;
  full_backing_required: boolean;
  halving_steps: bigint;
  id: PreviewIdentity;
  market_coverage_after: boolean;
  mode: number;
  rejection: number;
  required_im_q: bigint;
}

/**
 * `eros_risk::previews::AccountPreview`; enums are their numeric codes.
 */
export interface AccountPreview {
  cash_q: bigint;
  e0_q: bigint;
  e1_q: bigint;
  full_backing_required: boolean;
  id: PreviewIdentity;
  im_q: bigint;
  mark_equity_q: bigint;
  mm_q: bigint;
  orders: OrderSums;
  position_lots: bigint;
  projected_funding_q: bigint;
  projected_premium_q: bigint;
  projections_are_estimates: boolean;
  status: number;
}

/**
 * `eros_risk::views::MarketRiskView`; enums are their numeric codes.
 */
export interface MarketRiskView {
  accounting_state: number;
  as_of_time: bigint;
  floor_count: bigint;
  floor_cursor: bigint;
  floor_status: number;
  funding_fresh_through: bigint;
  index_available: boolean;
  index_wad: bigint;
  liquidation_cap_lots: bigint;
  liquidation_remaining_lots: bigint;
  mark_available: boolean;
  mark_wad: bigint;
  monitor_restricted: boolean;
  pending_work: number;
  pricing_mode: number;
  profile_hash: Uint8Array;
  risk_version: bigint;
  secs_to_t: bigint;
  stage: number;
}

/**
 * `eros_risk::settlement::SettlementView`; enums are their numeric codes.
 */
export interface SettlementView {
  account_count: bigint;
  accounting_complete: boolean;
  claims_enabled: boolean;
  final_outcome: number;
  halted: boolean;
  invalid_price_ready: boolean;
  oracle_finality_accepted: boolean;
  payout_cursor: bigint;
  phase: number;
  recovery_required: boolean;
  settlement_price_e18: bigint;
  snapshot_cursor: bigint;
  snapshot_id: Uint8Array;
  total_deficit_q: bigint;
  total_trader_payout_atoms: bigint;
}

/**
 * `eros_risk::views::AccountRiskView`; enums are their numeric codes.
 */
export interface AccountRiskView {
  as_of_time: bigint;
  cash_q: bigint;
  e0_q: bigint;
  e1_q: bigint;
  grace_active: boolean;
  grace_ends_at: bigint;
  im_q: bigint;
  liquidation_mode: number;
  mark_available: boolean;
  mark_equity_q: bigint;
  mm_q: bigint;
  orders: OrderSums;
  position_lots: bigint;
  stage: number;
  status: number;
  takeover_predicate: number;
  trader: number;
}

/**
 * `eros_risk::previews::PreviewIdentity`; enums are their numeric codes.
 */
export interface PreviewIdentity {
  accounting_state: number;
  as_of_time: bigint;
  index_available: boolean;
  index_wad: bigint;
  mark_available: boolean;
  mark_wad: bigint;
  market_order_epoch: bigint;
  pricing_mode: number;
  profile_hash: Uint8Array;
  risk_version: bigint;
  stage: number;
}

export type EngineError = { message: string };
