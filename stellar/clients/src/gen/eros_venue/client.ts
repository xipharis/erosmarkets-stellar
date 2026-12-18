import {Error, AssertionView, ContractEvent} from './types.ts';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  dispute(args: { assertion_id: Uint8Array; disputer: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  claim_of(args: { assertion_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<Uint8Array, Error>>>;
  market_of(args: { assertion_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<Uint8Array, Error>>>;
  status_of(args: { assertion_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<AssertionView, Error>>>;
  try_settle(args: { assertion_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  claim_unpaid(args: { assertion_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  minimum_bond(options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  bond_currency(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  assert_outcome(args: { market_id: Uint8Array; asserter: string | Address; nonce: bigint; claim: Uint8Array; liveness_secs: bigint; bond: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Uint8Array, Error>>>;
  arbiter_resolve(args: { assertion_id: Uint8Array; truthful: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  balance(args: { id: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  transfer(args: { from: string | Address; to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  bond_terms(args: { liveness_secs: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<[bigint, string | null], Error>>>;
  tholos_for(args: { liveness_secs: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<string | null, Error>>>;
  tholos_case(args: { assertion_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<[string, bigint] | null>>;
  init_receipt(args: { upstream: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  retire_receipt(args: { owner: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  /**
   * One-time registration for each distinct challenge duration. Upstream
   * administers no SAC and has no authority to transfer from an Eros wallet.
   */
  add_tholos_window(args: { wasm_hash: Uint8Array; liveness_secs: bigint; resolvers: Array<string | Address> }, options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAADgAAAAAAAAALQmFkQXJndW1lbnQAAAAAAQAAAAAAAAALQmFkRGVjaW1hbHMAAAAAAgAAAAAAAAAIT3ZlcmZsb3cAAAADAAAAAAAAAAlEdXBsaWNhdGUAAAAAAAAEAAAAAAAAABBVbmtub3duQXNzZXJ0aW9uAAAABQAAAAAAAAANTm90RGlzcHV0YWJsZQAAAAAAAAYAAAAAAAAADU5vdFJlc29sdmFibGUAAAAAAAAHAAAAAAAAAAtOb3RoaW5nSGVsZAAAAAAIAAAAAAAAAA9JbmV4YWN0VHJhbnNmZXIAAAAACQAAAAAAAAANV3JvbmdJbnN0YW5jZQAAAAAAAAoAAAAAAAAACE5vV2luZG93AAAACwAAAAAAAAAQVXBzdHJlYW1NaXNtYXRjaAAAAAwAAAAAAAAADkludmFsaWRSZWNlaXB0AAAAAAANAAAAAAAAAAxXcm9uZ05ldHdvcmsAAAAO", "AAAAAAAAAAAAAAAHZGlzcHV0ZQAAAAACAAAAAAAAAAxhc3NlcnRpb25faWQAAAPuAAAAIAAAAAAAAAAIZGlzcHV0ZXIAAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAIY2xhaW1fb2YAAAABAAAAAAAAAAxhc3NlcnRpb25faWQAAAPuAAAAIAAAAAEAAAPpAAAADgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAJbWFya2V0X29mAAAAAAAAAQAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAD6QAAA+4AAAAgAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAJc3RhdHVzX29mAAAAAAAAAQAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAD6QAAB9AAAAANQXNzZXJ0aW9uVmlldwAAAAAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAKdHJ5X3NldHRsZQAAAAAAAQAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAD6QAAAAEAAAfQAAAABUVycm9yAAAA", "AAAABQAAAAAAAAAAAAAAClBheW91dEhlbGQAAAAAAAEAAAALcGF5b3V0X2hlbGQAAAAAAgAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAAAAAAAAZhbW91bnQAAAAAAAoAAAAAAAAAAg==", "AAAAAAAAAAAAAAAMY2xhaW1fdW5wYWlkAAAAAQAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAMbWluaW11bV9ib25kAAAAAAAAAAEAAAAG", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAQAAAAAAAAAB2FyYml0ZXIAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAxtaW5pbXVtX2JvbmQAAAAGAAAAAAAAAA9idXJuZWRfYm9uZF9icHMAAAAABAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAANYm9uZF9jdXJyZW5jeQAAAAAAAAAAAAABAAAAEw==", "AAAAAAAAAAAAAAAOYXNzZXJ0X291dGNvbWUAAAAAAAYAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAhhc3NlcnRlcgAAABMAAAAAAAAABW5vbmNlAAAAAAAABgAAAAAAAAAFY2xhaW0AAAAAAAAOAAAAAAAAAA1saXZlbmVzc19zZWNzAAAAAAAABgAAAAAAAAAEYm9uZAAAAAYAAAABAAAD6QAAA+4AAAAgAAAH0AAAAAVFcnJvcgAAAA==", "AAAABQAAAAAAAAAAAAAADUFzc2VydGlvbk1hZGUAAAAAAAABAAAADmFzc2VydGlvbl9tYWRlAAAAAAAGAAAAAAAAAAxhc3NlcnRpb25faWQAAAPuAAAAIAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAIYXNzZXJ0ZXIAAAATAAAAAAAAAAAAAAAEYm9uZAAAAAYAAAAAAAAAAAAAAApleHBpcmVzX2F0AAAAAAAGAAAAAAAAAAAAAAAKY2xhaW1faGFzaAAAAAAD7gAAACAAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAADVVucGFpZENsYWltZWQAAAAAAAABAAAADnVucGFpZF9jbGFpbWVkAAAAAAADAAAAAAAAAAxhc3NlcnRpb25faWQAAAPuAAAAIAAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAAKAAAAAAAAAAI=", "AAAAAAAAAAAAAAAPYXJiaXRlcl9yZXNvbHZlAAAAAAIAAAAAAAAADGFzc2VydGlvbl9pZAAAA+4AAAAgAAAAAAAAAAh0cnV0aGZ1bAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAABQAAAAAAAAAAAAAAEEFzc2VydGlvblNldHRsZWQAAAABAAAAEWFzc2VydGlvbl9zZXR0bGVkAAAAAAAABAAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAAAAAAAAh0cnV0aGZ1bAAAAAEAAAAAAAAAAAAAAARwYWlkAAAACgAAAAAAAAAAAAAABmJ1cm5lZAAAAAAACgAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAAEUFzc2VydGlvbkRpc3B1dGVkAAAAAAAAAQAAABJhc3NlcnRpb25fZGlzcHV0ZWQAAAAAAAIAAAAAAAAADGFzc2VydGlvbl9pZAAAA+4AAAAgAAAAAQAAAAAAAAAIZGlzcHV0ZXIAAAATAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAAEUFzc2VydGlvblJlc29sdmVkAAAAAAAAAQAAABJhc3NlcnRpb25fcmVzb2x2ZWQAAAAAAAIAAAAAAAAADGFzc2VydGlvbl9pZAAAA+4AAAAgAAAAAQAAAAAAAAAIdHJ1dGhmdWwAAAABAAAAAAAAAAI=", "AAAAAAAAAAAAAAAHYmFsYW5jZQAAAAABAAAAAAAAAAJpZAAAAAAAEwAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAIdHJhbnNmZXIAAAADAAAAAAAAAARmcm9tAAAAEwAAAAAAAAACdG8AAAAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAKYm9uZF90ZXJtcwAAAAAAAQAAAAAAAAANbGl2ZW5lc3Nfc2VjcwAAAAAAAAYAAAABAAAD6QAAA+0AAAACAAAABgAAA+gAAAATAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAKdGhvbG9zX2ZvcgAAAAAAAQAAAAAAAAANbGl2ZW5lc3Nfc2VjcwAAAAAAAAYAAAABAAAD6QAAA+gAAAATAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAALdGhvbG9zX2Nhc2UAAAAAAQAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAD6AAAA+0AAAACAAAAEwAAAAY=", "AAAAAAAAAAAAAAAMaW5pdF9yZWNlaXB0AAAAAQAAAAAAAAAIdXBzdHJlYW0AAAATAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAABQAAAAAAAAAAAAAAC1Rob2xvc0JvdW5kAAAAAAEAAAAMdGhvbG9zX2JvdW5kAAAAAwAAAAAAAAAMYXNzZXJ0aW9uX2lkAAAD7gAAACAAAAABAAAAAAAAAAh1cHN0cmVhbQAAABMAAAAAAAAAAAAAAAJpZAAAAAAABgAAAAAAAAAC", "AAAABQAAAAAAAAAAAAAAC1dpbmRvd0FkZGVkAAAAAAEAAAAMd2luZG93X2FkZGVkAAAAAwAAAAAAAAANbGl2ZW5lc3Nfc2VjcwAAAAAAAAYAAAABAAAAAAAAAAh1cHN0cmVhbQAAABMAAAAAAAAAAAAAAAdyZWNlaXB0AAAAABMAAAAAAAAAAg==", "AAAAAAAAAAAAAAAOcmV0aXJlX3JlY2VpcHQAAAAAAAIAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAI1PbmUtdGltZSByZWdpc3RyYXRpb24gZm9yIGVhY2ggZGlzdGluY3QgY2hhbGxlbmdlIGR1cmF0aW9uLiBVcHN0cmVhbQphZG1pbmlzdGVycyBubyBTQUMgYW5kIGhhcyBubyBhdXRob3JpdHkgdG8gdHJhbnNmZXIgZnJvbSBhbiBFcm9zIHdhbGxldC4AAAAAAAARYWRkX3Rob2xvc193aW5kb3cAAAAAAAADAAAAAAAAAAl3YXNtX2hhc2gAAAAAAAPuAAAAIAAAAAAAAAANbGl2ZW5lc3Nfc2VjcwAAAAAAAAYAAAAAAAAACXJlc29sdmVycwAAAAAAA+oAAAATAAAAAQAAA+kAAAATAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAQAAABtUaGUgc3RhdGUgb2Ygb25lIGFzc2VydGlvbi4AAAAAAAAAAA1Bc3NlcnRpb25WaWV3AAAAAAAACgAAAAAAAAAIYXNzZXJ0ZXIAAAATAAAAAAAAAARib25kAAAABgAAAAAAAAAKY2xhaW1faGFzaAAAAAAD7gAAACAAAAAUTnVsbCB1bnRpbCBkaXNwdXRlZC4AAAAIZGlzcHV0ZXIAAAPoAAAAEwAAAAAAAAAKZXhwaXJlc19hdAAAAAAABgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAACHJlc29sdmVkAAAAAQAAAAAAAAAHc2V0dGxlZAAAAAABAAAAJE1lYW5pbmdmdWwgb25jZSByZXNvbHZlZCBvciBzZXR0bGVkLgAAAAh0cnV0aGZ1bAAAAAEAAAA/U2l4LWRlY2ltYWwgYXRvbXMgaGVsZCBpbiBlc2Nyb3cgcGVuZGluZyBhIHN1Y2Nlc3NmdWwgdHJhbnNmZXIuAAAAAAZ1bnBhaWQAAAAAAAo="]),
      options
    );
  }

   static deploy<T = Client>(args: { arbiter: string | Address; token: string | Address; minimum_bond: bigint; burned_bond_bps: number }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    dispute : this.txFromJson<Result<null, Error>>,  claim_of : this.txFromJson<Result<Uint8Array, Error>>,  market_of : this.txFromJson<Result<Uint8Array, Error>>,  status_of : this.txFromJson<Result<AssertionView, Error>>,  try_settle : this.txFromJson<Result<boolean, Error>>,  claim_unpaid : this.txFromJson<Result<null, Error>>,  minimum_bond : this.txFromJson<bigint>,  bond_currency : this.txFromJson<string>,  assert_outcome : this.txFromJson<Result<Uint8Array, Error>>,  arbiter_resolve : this.txFromJson<Result<null, Error>>,  balance : this.txFromJson<Result<bigint, Error>>,  transfer : this.txFromJson<Result<null, Error>>,  bond_terms : this.txFromJson<Result<[bigint, string | null], Error>>,  tholos_for : this.txFromJson<Result<string | null, Error>>,  tholos_case : this.txFromJson<[string, bigint] | null>,  init_receipt : this.txFromJson<Result<null, Error>>,  retire_receipt : this.txFromJson<Result<null, Error>>,  add_tholos_window : this.txFromJson<Result<string, Error>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

  /**
   * Parse a raw contract event (topics + data) into a typed {@link ContractEvent}.
   */
  parseEvent(topics: xdr.ScVal[] | string[], data: xdr.ScVal | string): ContractEvent | undefined {
    return this.spec.parseEvent(topics, data) as ContractEvent | undefined;
  }
  /**
   * Build a topics filter row for the "PayoutHeld" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  payoutHeldEventFilter(topicValues?: { assertion_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("PayoutHeld", topicValues);
  }
  /**
   * Build a topics filter row for the "AssertionMade" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  assertionMadeEventFilter(topicValues?: { assertion_id?: Uint8Array; market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("AssertionMade", topicValues);
  }
  /**
   * Build a topics filter row for the "UnpaidClaimed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  unpaidClaimedEventFilter(topicValues?: { assertion_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("UnpaidClaimed", topicValues);
  }
  /**
   * Build a topics filter row for the "AssertionSettled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  assertionSettledEventFilter(topicValues?: { assertion_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("AssertionSettled", topicValues);
  }
  /**
   * Build a topics filter row for the "AssertionDisputed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  assertionDisputedEventFilter(topicValues?: { assertion_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("AssertionDisputed", topicValues);
  }
  /**
   * Build a topics filter row for the "AssertionResolved" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  assertionResolvedEventFilter(topicValues?: { assertion_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("AssertionResolved", topicValues);
  }
  /**
   * Build a topics filter row for the "TholosBound" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  tholosBoundEventFilter(topicValues?: { assertion_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("TholosBound", topicValues);
  }
  /**
   * Build a topics filter row for the "WindowAdded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  windowAddedEventFilter(topicValues?: { liveness_secs?: bigint }): string[] {
    return this.spec.eventTopicFilter("WindowAdded", topicValues);
  }
}