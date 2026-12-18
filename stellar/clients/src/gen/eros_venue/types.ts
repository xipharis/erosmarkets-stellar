import {Address} from '@stellar/stellar-sdk';

    /**
 * Error Enum: Error
 */
export const Error = {
  1 : { message: "BadArgument" },
  2 : { message: "BadDecimals" },
  3 : { message: "Overflow" },
  4 : { message: "Duplicate" },
  5 : { message: "UnknownAssertion" },
  6 : { message: "NotDisputable" },
  7 : { message: "NotResolvable" },
  8 : { message: "NothingHeld" },
  9 : { message: "InexactTransfer" },
  10 : { message: "WrongInstance" },
  11 : { message: "NoWindow" },
  12 : { message: "UpstreamMismatch" },
  13 : { message: "InvalidReceipt" },
  14 : { message: "WrongNetwork" }
}

/**
 * Event: PayoutHeld
 */
export interface PayoutHeldEvent {
  name: "PayoutHeld";
  data: {
    assertion_id: Uint8Array;
    amount?: bigint;
  };
}

/**
 * Event: AssertionMade
 */
export interface AssertionMadeEvent {
  name: "AssertionMade";
  data: {
    assertion_id: Uint8Array;
    market_id: Uint8Array;
    asserter?: string;
    bond?: bigint;
    expires_at?: bigint;
    claim_hash?: Uint8Array;
  };
}

/**
 * Event: UnpaidClaimed
 */
export interface UnpaidClaimedEvent {
  name: "UnpaidClaimed";
  data: {
    assertion_id: Uint8Array;
    to?: string;
    amount?: bigint;
  };
}

/**
 * Event: AssertionSettled
 */
export interface AssertionSettledEvent {
  name: "AssertionSettled";
  data: {
    assertion_id: Uint8Array;
    truthful?: boolean;
    paid?: bigint;
    burned?: bigint;
  };
}

/**
 * Event: AssertionDisputed
 */
export interface AssertionDisputedEvent {
  name: "AssertionDisputed";
  data: {
    assertion_id: Uint8Array;
    disputer?: string;
  };
}

/**
 * Event: AssertionResolved
 */
export interface AssertionResolvedEvent {
  name: "AssertionResolved";
  data: {
    assertion_id: Uint8Array;
    truthful?: boolean;
  };
}

/**
 * Event: TholosBound
 */
export interface TholosBoundEvent {
  name: "TholosBound";
  data: {
    assertion_id: Uint8Array;
    upstream?: string;
    id?: bigint;
  };
}

/**
 * Event: WindowAdded
 */
export interface WindowAddedEvent {
  name: "WindowAdded";
  data: {
    liveness_secs: bigint;
    upstream?: string;
    receipt?: string;
  };
}

/**
 * The state of one assertion.
 */
export interface AssertionView {
  asserter: string;
  bond: bigint;
  claim_hash: Uint8Array;
  /**
   * Null until disputed.
   */
  disputer: string | null;
  expires_at: bigint;
  market_id: Uint8Array;
  resolved: boolean;
  settled: boolean;
  /**
   * Meaningful once resolved or settled.
   */
  truthful: boolean;
  /**
   * Six-decimal atoms held in escrow pending a successful transfer.
   */
  unpaid: bigint;
}
    export type ContractEvent = PayoutHeldEvent | AssertionMadeEvent | UnpaidClaimedEvent | AssertionSettledEvent | AssertionDisputedEvent | AssertionResolvedEvent | TholosBoundEvent | WindowAddedEvent;
export type Error = { message: string };
