

    /**
 * One order (`Book.Place`).
 */
export interface PlaceArgs {
  /**
   * Last ledger the order can execute in; 0 = no expiry.
   */
  expiry_ledger: number;
  is_buy: boolean;
  /**
   * 0 = limit, 1 = immediate-or-cancel, 2 = post-only.
   */
  kind: number;
  /**
   * Makers this order may examine.
   */
  max_fills: number;
  reduce_only: boolean;
  /**
   * Lots of 0.001 claim.
   */
  size: bigint;
  /**
   * Price in thousandths, 1..=999.
   */
  tick: number;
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

export type EngineError = { message: string };
