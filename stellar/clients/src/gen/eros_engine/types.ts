import {Address} from '@stellar/stellar-sdk';

    /**
 * Event: MarketDeployed
 */
export interface MarketDeployedEvent {
  name: "MarketDeployed";
  data: {
    market_id: Uint8Array;
    listing_hash?: Uint8Array;
    scheduled_t?: bigint;
  };
}

/**
 * Event: RolloverAdvanced
 */
export interface RolloverAdvancedEvent {
  name: "RolloverAdvanced";
  data: {
    market_id: Uint8Array;
    epoch?: bigint;
    cursor?: bigint;
    count?: bigint;
    pages?: number;
    completed?: boolean;
  };
}

/**
 * What a halt froze.
 */
export interface HaltInfo {
  /**
   * The economic halt time (unix seconds).
   */
  economic_halt_at: bigint;
  halted: boolean;
  /**
   * Open interest at the halt, in lots.
   */
  oi_halt_lots: bigint;
}

/**
 * FinalOutcome codes here are the engine's (0 unset, 1 NO, 2 YES, 3 INVALID).
 * An INVALID outcome may be final before the target captures its price.
 */
export interface OutcomeState {
  final_outcome: number;
  halted: boolean;
  invalid_price_wad: bigint | null;
  snapshot_id: Uint8Array;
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
 * Progress of a chunked job.
 */
export interface Progress {
  count: bigint;
  cursor: bigint;
  done: boolean;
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
    export type ContractEvent = MarketDeployedEvent | RolloverAdvancedEvent;
export type EngineError = { message: string };
