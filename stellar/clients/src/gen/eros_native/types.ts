import {Address} from '@stellar/stellar-sdk';

    /**
 * Union: Init
 */
 export type Init =
  /**
   * Governance, trusted oracle (registry and resolver), collateral SAC.
   */
  { tag: "Vault"; values: readonly [string, string, string] } |
  /**
   * Issuing vault, market id, true for YES. Created by the vault.
   */
  { tag: "Outcome"; values: readonly [string, Uint8Array, boolean] };

/**
 * Error Enum: Error
 */
export const Error = {
  1 : { message: "BadConfig" },
  2 : { message: "AlreadyBound" },
  3 : { message: "NotBound" },
  4 : { message: "NotListed" },
  5 : { message: "BindingMismatch" },
  6 : { message: "IssuanceClosed" },
  7 : { message: "CapExceeded" },
  8 : { message: "ZeroAmount" },
  9 : { message: "Resolved" },
  10 : { message: "NotResolved" },
  11 : { message: "FinalityNotAccepted" },
  12 : { message: "InvalidPricePending" },
  13 : { message: "BadSettlementPrice" },
  14 : { message: "BadListing" },
  15 : { message: "BadOutcome" },
  16 : { message: "ConflictingFinalOutcome" },
  17 : { message: "ScheduledHaltNotYet" },
  18 : { message: "MarketExists" },
  19 : { message: "Overflow" },
  20 : { message: "BadDecimals" },
  21 : { message: "InexactTransfer" },
  22 : { message: "VaultExists" },
  23 : { message: "NoVault" },
  24 : { message: "WrongInstance" },
  25 : { message: "BadAmount" },
  26 : { message: "InsufficientBalance" },
  27 : { message: "InsufficientAllowance" },
  28 : { message: "BadExpiry" },
  29 : { message: "BadRecipient" },
  30 : { message: "TradingClosed" },
  31 : { message: "NotLive" },
  32 : { message: "NotOwner" },
  33 : { message: "BookFull" },
  34 : { message: "BadTick" },
  35 : { message: "BadSize" },
  36 : { message: "BadMaxFills" },
  37 : { message: "PostOnlyCrosses" },
  38 : { message: "BadOrderKind" },
  39 : { message: "NoAccount" },
  40 : { message: "AlreadyClaimed" },
  41 : { message: "BookInvariant" }
}

/**
 * Struct: Config
 */
export interface Config {
  governance: string;
  oracle: string;
  scale: bigint;
  token: string;
}

/**
 * Struct: TokenInfo
 */
export interface TokenInfo {
  issuer: string;
  market_id: Uint8Array;
  yes: boolean;
}

/**
 * Struct: Top
 */
export interface Top {
  ask_lots: bigint;
  ask_tick: number;
  bid_lots: bigint;
  bid_tick: number;
  /**
   * False if the bounded scan did not reach the end of both best levels.
   */
  complete: boolean;
  /**
   * First expired or invalidated order seen. Anyone can prune it.
   */
  stale_id: number;
}

/**
 * Struct: OrderInfo
 */
export interface OrderInfo {
  current: boolean;
  expiry_ledger: bigint;
  id: number;
  is_buy: boolean;
  owner: string;
  size: bigint;
  tick: number;
}

/**
 * Struct: SpotOrder
 */
export interface SpotOrder {
  /**
   * Inclusive, zero for no expiry.
   */
  expiry_ledger: number;
  is_buy: boolean;
  /**
   * 0 limit, 1 immediate-or-cancel, 2 post-only.
   */
  kind: number;
  max_fills: number;
  /**
   * Lots of 1,000 outcome atoms.
   */
  size: bigint;
  /**
   * Cash atoms per 1,000 outcome atoms.
   */
  tick: number;
  yes: boolean;
}

/**
 * Event: SpotFill
 */
export interface SpotFillEvent {
  name: "SpotFill";
  data: {
    market_id: Uint8Array;
    yes: boolean;
    maker_order?: number;
    maker?: number;
    taker?: number;
    tick?: number;
    size?: bigint;
  };
}

/**
 * Event: SpotPlaced
 */
export interface SpotPlacedEvent {
  name: "SpotPlaced";
  data: {
    market_id: Uint8Array;
    yes: boolean;
    id?: number;
    trader?: number;
    is_buy?: boolean;
    tick?: number;
    size?: bigint;
    expiry_ledger?: bigint;
  };
}

/**
 * Event: SpotCancelled
 */
export interface SpotCancelledEvent {
  name: "SpotCancelled";
  data: {
    market_id: Uint8Array;
    yes: boolean;
    id?: number;
    size?: bigint;
    reason?: number;
  };
}

/**
 * Event: SpotCancelledAll
 */
export interface SpotCancelledAllEvent {
  name: "SpotCancelledAll";
  data: {
    market_id: Uint8Array;
    yes: boolean;
    trader?: number;
    epoch?: bigint;
  };
}

/**
 * Struct: Spot
 */
export interface Spot {
  final_outcome: number;
  halt_recorded_at: bigint;
  halted: boolean;
  listing: EngineListing;
  listing_hash: Uint8Array;
  snapshot_id: Uint8Array;
}

/**
 * Event: SpotHalted
 */
export interface SpotHaltedEvent {
  name: "SpotHalted";
  data: {
    market_id: Uint8Array;
    scheduled_t?: bigint;
    snapshot_id?: Uint8Array;
  };
}

/**
 * Event: SpotSettled
 */
export interface SpotSettledEvent {
  name: "SpotSettled";
  data: {
    market_id: Uint8Array;
    final_outcome?: number;
  };
}

/**
 * Event: SpotMarketDeployed
 */
export interface SpotMarketDeployedEvent {
  name: "SpotMarketDeployed";
  data: {
    market_id: Uint8Array;
    listing_hash?: Uint8Array;
    scheduled_t?: bigint;
  };
}

/**
 * Event: Burned
 */
export interface BurnedEvent {
  name: "Burned";
  data: {
    from: string;
    amount: bigint;
  };
}

/**
 * Event: Minted
 */
export interface MintedEvent {
  name: "Minted";
  data: {
    to: string;
    amount: bigint;
  };
}

/**
 * Event: Approved
 */
export interface ApprovedEvent {
  name: "Approved";
  data: {
    from: string;
    spender: string;
    amount: bigint;
    live_until_ledger: number;
  };
}

/**
 * Event: Transferred
 */
export interface TransferredEvent {
  name: "Transferred";
  data: {
    from: string;
    to: string;
    amount?: bigint;
    to_muxed_id?: bigint | null;
  };
}

/**
 * Event: Bound
 */
export interface BoundEvent {
  name: "Bound";
  data: {
    market_id: Uint8Array;
    target?: string;
    listing_hash?: Uint8Array;
  };
}

/**
 * Event: Split
 */
export interface SplitEvent {
  name: "Split";
  data: {
    market_id: Uint8Array;
    owner: string;
    receiver?: string;
    atoms?: bigint;
  };
}

/**
 * Event: Merged
 */
export interface MergedEvent {
  name: "Merged";
  data: {
    market_id: Uint8Array;
    owner: string;
    receiver?: string;
    atoms?: bigint;
  };
}

/**
 * Event: Redeemed
 */
export interface RedeemedEvent {
  name: "Redeemed";
  data: {
    market_id: Uint8Array;
    owner: string;
    receiver?: string;
    yes_atoms?: bigint;
    no_atoms?: bigint;
    paid?: bigint;
  };
}

/**
 * Struct: OutcomeVault
 */
export interface OutcomeVault {
  final_outcome: number;
  issuance_cap: bigint;
  listing_hash: Uint8Array;
  market_id: Uint8Array;
  no: string;
  /**
   * Net splits less merges. Fixed after resolution.
   */
  outstanding_sets: bigint;
  payout_yes_wad: bigint;
  resolved: boolean;
  rules_hash: Uint8Array;
  scheduled_t: bigint;
  target: string | null;
  total_redeemed_atoms: bigint;
  yes: string;
}

/**
 * Event: ResolutionSynced
 */
export interface ResolutionSyncedEvent {
  name: "ResolutionSynced";
  data: {
    market_id: Uint8Array;
    outcome?: number;
    payout_yes_wad?: bigint;
    snapshot_id?: Uint8Array;
    outstanding_sets?: bigint;
  };
}

/**
 * Event: OutcomeVaultCreated
 */
export interface OutcomeVaultCreatedEvent {
  name: "OutcomeVaultCreated";
  data: {
    market_id: Uint8Array;
    yes?: string;
    no?: string;
    issuance_cap?: bigint;
  };
}

/**
 * Struct: Position
 */
export interface Position {
  /**
   * Shares reserved for resting asks.
   */
  ask_atoms: bigint;
  /**
   * Cash reserved for resting bids on this outcome.
   */
  bid_atoms: bigint;
  epoch: bigint;
  free_atoms: bigint;
}

/**
 * Struct: SpotTotals
 */
export interface SpotTotals {
  /**
   * Complete sets less merges and claims actually paid.
   */
  backing_atoms: bigint;
  /**
   * Free cash and cash on resting bids, including matched proceeds.
   */
  cash_atoms: bigint;
  no_atoms: bigint;
  traders: number;
  yes_atoms: bigint;
}

/**
 * Struct: SpotAccount
 */
export interface SpotAccount {
  cash_atoms: bigint;
  claimed: boolean;
  no: Position;
  trader: number;
  yes: Position;
}

/**
 * Event: SpotClaimed
 */
export interface SpotClaimedEvent {
  name: "SpotClaimed";
  data: {
    market_id: Uint8Array;
    owner: string;
    cash_atoms?: bigint;
    yes_atoms?: bigint;
    no_atoms?: bigint;
    paid_atoms?: bigint;
  };
}

/**
 * Event: SpotMovement
 */
export interface SpotMovementEvent {
  name: "SpotMovement";
  data: {
    market_id: Uint8Array;
    owner: string;
    action?: string;
    atoms?: bigint;
  };
}

/**
 * Event: SharesTransferred
 */
export interface SharesTransferredEvent {
  name: "SharesTransferred";
  data: {
    market_id: Uint8Array;
    owner: string;
    receiver?: string;
    yes?: boolean;
    atoms?: bigint;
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
    export type ContractEvent = SpotFillEvent | SpotPlacedEvent | SpotCancelledEvent | SpotCancelledAllEvent | SpotHaltedEvent | SpotSettledEvent | SpotMarketDeployedEvent | BurnedEvent | MintedEvent | ApprovedEvent | TransferredEvent | BoundEvent | SplitEvent | MergedEvent | RedeemedEvent | ResolutionSyncedEvent | OutcomeVaultCreatedEvent | SpotClaimedEvent | SpotMovementEvent | SharesTransferredEvent;
export type Error = { message: string };
