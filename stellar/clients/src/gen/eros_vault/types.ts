import {Address} from '@stellar/stellar-sdk';

    /**
 * Event: ModulesSet
 */
export interface ModulesSetEvent {
  name: "ModulesSet";
  data: {
    modules?: Array<string>;
  };
}

/**
 * Every engine event of one call, in order, in the layout of `clients/src/engine-events.json`.
 * One batch per call keeps a full book sweep inside the network's 16 KiB event limit.
 */
export interface EngineEventsEvent {
  name: "EngineEvents";
  data: {
    market_id: Uint8Array;
    events?: Uint8Array;
  };
}

/**
 * Event: BackstopFunded
 */
export interface BackstopFundedEvent {
  name: "BackstopFunded";
  data: {
    market_id: Uint8Array;
    atoms?: bigint;
    earmarked_atoms?: bigint;
  };
}

/**
 * Vault totals: tokens held are at least `recognized_atoms * scale`.
 */
export interface VaultTotals {
  recognized_atoms: bigint;
  total_fee_escrow_q: bigint;
}

/**
 * An owner's global vault balance.
 */
export interface VaultBalance {
  fee_escrow_q: bigint;
  free_atoms: bigint;
}

/**
 * Vault entries. Values are opaque bytes in the layouts of `eros_risk::state`.
 */
 export type Key =
  /**
   * Instance: [`Global`].
   */
  { tag: "Global"; values: void } |
  /**
   * Instance: the module contracts allowed to commit.
   */
  { tag: "Modules"; values: void } |
  /**
   * Vault totals.
   */
  { tag: "Vault"; values: void } |
  /**
   * One owner's free balance and fee escrow.
   */
  { tag: "Funds"; values: readonly [Uint8Array] } |
  /**
   * The address a 32-byte engine key stands for.
   */
  { tag: "Who"; values: readonly [Uint8Array] } |
  { tag: "Config"; values: readonly [Uint8Array] } |
  { tag: "Core"; values: readonly [Uint8Array] } |
  { tag: "BookHead"; values: readonly [Uint8Array] } |
  /**
   * (market, table, page).
   */
  { tag: "Page"; values: readonly [Uint8Array, number, number] } |
  /**
   * (market, owner) -> trader row, u32 little-endian.
   */
  { tag: "Trader"; values: readonly [Uint8Array, Uint8Array] } |
  /**
   * (market, keeper) -> fee Q.
   */
  { tag: "Keeper"; values: readonly [Uint8Array, Uint8Array] } |
  /**
   * Backstop atoms earmarked to a market.
   */
  { tag: "Backstop"; values: readonly [Uint8Array] };

/**
 * Struct: Write
 */
export interface Write {
  key: Key;
  value: Uint8Array;
}

/**
 * Everything one module call changes.
 */
export interface Commit {
  /**
   * Engine events in order, in the layout of `clients/src/engine-events.json`.
   */
  events: Uint8Array;
  market_id: Uint8Array;
  payouts: Array<Payout>;
  /**
   * Addresses that authorized the call; the vault binds their keys on first use.
   */
  signers: Array<string>;
  writes: Array<Write>;
}

/**
 * Deployment constants, set once by the vault's constructor.
 */
export interface Global {
  backstop_allocator: string;
  governance: string;
  /**
   * `PricingProfile` code: 0 Production, 1 FastTestnet.
   */
  pricing_profile: number;
  registry: string;
  resolution_authority: string;
  /**
   * Token units per engine atom: `10^(decimals - 6)`.
   */
  scale: bigint;
  token: string;
  treasury: string;
}

/**
 * A token payout to the address bound to `owner`.
 */
export interface Payout {
  atoms: bigint;
  owner: Uint8Array;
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
    export type ContractEvent = ModulesSetEvent | EngineEventsEvent | BackstopFundedEvent;
export type EngineError = { message: string };
