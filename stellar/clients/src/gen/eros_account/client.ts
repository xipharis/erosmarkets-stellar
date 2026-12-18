import {EngineError, ObservationArgs} from './types.ts';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address} from '@stellar/stellar-sdk';

export interface Client {
  /**
   * Pay `owner`'s settled entitlement to `owner`; anyone may call it.
   */
  claim(args: { market_id: Uint8Array; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, EngineError>>>;
  /**
   * The vault this module works on.
   */
  vault(options?: MethodOptions): Promise<AssembledTransaction<Result<string, EngineError>>>;
  /**
   * Collateral back from a market to the free balance, if the account stays safe.
   */
  release(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Free balance into a market as trading collateral; registers a first-time trader.
   */
  allocate(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Record one sample of the book's depth; true when it sealed an observation.
   */
  sample_perp(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, EngineError>>>;
  /**
   * As `claim`, named for the engine specification's `claimTrader`: it pays the whole
   * entitlement at once, and answers `BadState` before claims open.
   */
  claim_trader(args: { market_id: Uint8Array; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, EngineError>>>;
  /**
   * A gift of `owner`'s free balance to an active market's reserve. It buys no shares and
   * cannot be redeemed.
   */
  donate_reserve(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Escrow a holder's reserve redemption for `claim`; anyone may call it.
   */
  redeem_reserve(args: { market_id: Uint8Array; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, EngineError>>>;
  /**
   * Start a reserve holder's seven-day redemption notice.
   */
  reserve_notice(args: { owner: string | Address; market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * A keeper's whole fee atoms from this market to their free balance.
   */
  withdraw_keeper(args: { keeper: string | Address; market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, EngineError>>>;
  /**
   * Free balance into a market's reserve, for reserve shares. Refused once the market is
   * active, when the same money would earn no shares: see `donate_reserve`.
   */
  allocate_reserve(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Escrow the treasury's share for `claim` by the treasury; anyone may call it.
   */
  withdraw_treasury(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, EngineError>>>;
  /**
   * Submit an index observation signed by the listing's index key over
   * `observation_message(domain, observation)`. Anyone may relay it.
   */
  submit_observation(args: { market_id: Uint8Array; observation: ObservationArgs; signature: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAEFQYXkgYG93bmVyYCdzIHNldHRsZWQgZW50aXRsZW1lbnQgdG8gYG93bmVyYDsgYW55b25lIG1heSBjYWxsIGl0LgAAAAAAAAVjbGFpbQAAAAAAAAIAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAB9UaGUgdmF1bHQgdGhpcyBtb2R1bGUgd29ya3Mgb24uAAAAAAV2YXVsdAAAAAAAAAAAAAABAAAD6QAAABMAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAE1Db2xsYXRlcmFsIGJhY2sgZnJvbSBhIG1hcmtldCB0byB0aGUgZnJlZSBiYWxhbmNlLCBpZiB0aGUgYWNjb3VudCBzdGF5cyBzYWZlLgAAAAAAAAdyZWxlYXNlAAAAAAMAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABWF0b21zAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAFBGcmVlIGJhbGFuY2UgaW50byBhIG1hcmtldCBhcyB0cmFkaW5nIGNvbGxhdGVyYWw7IHJlZ2lzdGVycyBhIGZpcnN0LXRpbWUgdHJhZGVyLgAAAAhhbGxvY2F0ZQAAAAMAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABWF0b21zAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAEpSZWNvcmQgb25lIHNhbXBsZSBvZiB0aGUgYm9vaydzIGRlcHRoOyB0cnVlIHdoZW4gaXQgc2VhbGVkIGFuIG9ic2VydmF0aW9uLgAAAAAAC3NhbXBsZV9wZXJwAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAABAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAAJFBcyBgY2xhaW1gLCBuYW1lZCBmb3IgdGhlIGVuZ2luZSBzcGVjaWZpY2F0aW9uJ3MgYGNsYWltVHJhZGVyYDogaXQgcGF5cyB0aGUgd2hvbGUKZW50aXRsZW1lbnQgYXQgb25jZSwgYW5kIGFuc3dlcnMgYEJhZFN0YXRlYCBiZWZvcmUgY2xhaW1zIG9wZW4uAAAAAAAADGNsYWltX3RyYWRlcgAAAAIAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABXZhdWx0AAAAAAAAEwAAAAA=", "AAAAAAAAAGlBIGdpZnQgb2YgYG93bmVyYCdzIGZyZWUgYmFsYW5jZSB0byBhbiBhY3RpdmUgbWFya2V0J3MgcmVzZXJ2ZS4gSXQgYnV5cyBubyBzaGFyZXMgYW5kCmNhbm5vdCBiZSByZWRlZW1lZC4AAAAAAAAOZG9uYXRlX3Jlc2VydmUAAAAAAAMAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABWF0b21zAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAEVFc2Nyb3cgYSBob2xkZXIncyByZXNlcnZlIHJlZGVtcHRpb24gZm9yIGBjbGFpbWA7IGFueW9uZSBtYXkgY2FsbCBpdC4AAAAAAAAOcmVkZWVtX3Jlc2VydmUAAAAAAAIAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAD6QAAAAsAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAADVTdGFydCBhIHJlc2VydmUgaG9sZGVyJ3Mgc2V2ZW4tZGF5IHJlZGVtcHRpb24gbm90aWNlLgAAAAAAAA5yZXNlcnZlX25vdGljZQAAAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAEJBIGtlZXBlcidzIHdob2xlIGZlZSBhdG9tcyBmcm9tIHRoaXMgbWFya2V0IHRvIHRoZWlyIGZyZWUgYmFsYW5jZS4AAAAAAA93aXRoZHJhd19rZWVwZXIAAAAAAgAAAAAAAAAGa2VlcGVyAAAAAAATAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAPpAAAACwAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAJxGcmVlIGJhbGFuY2UgaW50byBhIG1hcmtldCdzIHJlc2VydmUsIGZvciByZXNlcnZlIHNoYXJlcy4gUmVmdXNlZCBvbmNlIHRoZSBtYXJrZXQgaXMKYWN0aXZlLCB3aGVuIHRoZSBzYW1lIG1vbmV5IHdvdWxkIGVhcm4gbm8gc2hhcmVzOiBzZWUgYGRvbmF0ZV9yZXNlcnZlYC4AAAAQYWxsb2NhdGVfcmVzZXJ2ZQAAAAMAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABWF0b21zAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAExFc2Nyb3cgdGhlIHRyZWFzdXJ5J3Mgc2hhcmUgZm9yIGBjbGFpbWAgYnkgdGhlIHRyZWFzdXJ5OyBhbnlvbmUgbWF5IGNhbGwgaXQuAAAAEXdpdGhkcmF3X3RyZWFzdXJ5AAAAAAAAAQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAD6QAAAAsAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAINTdWJtaXQgYW4gaW5kZXggb2JzZXJ2YXRpb24gc2lnbmVkIGJ5IHRoZSBsaXN0aW5nJ3MgaW5kZXgga2V5IG92ZXIKYG9ic2VydmF0aW9uX21lc3NhZ2UoZG9tYWluLCBvYnNlcnZhdGlvbilgLiBBbnlvbmUgbWF5IHJlbGF5IGl0LgAAAAASc3VibWl0X29ic2VydmF0aW9uAAAAAAADAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAALb2JzZXJ2YXRpb24AAAAH0AAAAA9PYnNlcnZhdGlvbkFyZ3MAAAAAAAAAAAlzaWduYXR1cmUAAAAAAAPuAAAAQAAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAQAAADhBIHNpZ25lZCBpbmRleCBvYnNlcnZhdGlvbiAoYFByaWNlSW5ncmVzcy5PYnNlcnZhdGlvbmApLgAAAAAAAAAPT2JzZXJ2YXRpb25BcmdzAAAAAAoAAAAAAAAADmFza19kZXB0aF9sb3RzAAAAAAAMAAAAAAAAAA5iaWRfZGVwdGhfbG90cwAAAAAADAAAAAAAAAAOaW1wYWN0X2Fza193YWQAAAAAAAwAAAAAAAAADmltcGFjdF9iaWRfd2FkAAAAAAAMAAAAAAAAAAtvYnNlcnZlZF9hdAAAAAAGAAAAAAAAAAlwcmljZV93YWQAAAAAAAAMAAAAAAAAAAxwdWJsaXNoZWRfYXQAAAAGAAAAAAAAAAhzZXF1ZW5jZQAAAAYAAAAAAAAACXNvdXJjZV9pZAAAAAAAA+4AAAAgAAAAAAAAABFzb3VyY2VfcnVsZXNfaGFzaAAAAAAAA+4AAAAg", "AAAABAAAAEdUaGUgY29udHJhY3QncyBvd24gZXJyb3JzLCB0aGVuIGV2ZXJ5IGVuZ2luZSwgYm9vayBhbmQgbWF0aCBlcnJvciBuYW1lLgAAAAAAAAAAC0VuZ2luZUVycm9yAAAAAFUAAAAAAAAADFVuYXV0aG9yaXplZAAAAAEAAAAAAAAAEUludmFsaWREZXBlbmRlbmN5AAAAAAAAAgAAAAAAAAAOSW52YWxpZExpc3RpbmcAAAAAAAMAAAAAAAAADE1hcmtldEV4aXN0cwAAAAQAAAAAAAAAE0xpc3RpbmdIYXNoTWlzbWF0Y2gAAAAABQAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAAAYAAAAAAAAAD0FkZHJlc3NDb25mbGljdAAAAAAHAAAAAAAAAAhCYWRUb2tlbgAAAAgAAAAAAAAAC0JhZEFyZ3VtZW50AAAAAAkAAAAAAAAADUludmFsaWRCb3VuZHMAAAAAAAAKAAAAAAAAAA1TdGFsZVNuYXBzaG90AAAAAAAACwAAAAAAAAAPSW52YWxpZFByb2dyZXNzAAAAAAwAAAAAAAAADkV2ZW50c1Rvb0xhcmdlAAAAAAANAAAAAAAAAAhCYWRTdGF0ZQAAAGQAAAAAAAAACEJhZFVuaXRzAAAAZQAAAAAAAAAIQ292ZXJhZ2UAAABmAAAAAAAAAAhSZWplY3RlZAAAAGcAAAAAAAAABVN0YWxlAAAAAAAAaAAAAAAAAAAGTG9ja2VkAAAAAABpAAAAAAAAAA5UcmFuc2ZlckZhaWxlZAAAAAAAagAAAAAAAAALV3JvbmdNYXJrZXQAAAAAawAAAAAAAAANVW5rbm93blNvdXJjZQAAAAAAAGwAAAAAAAAAF1NvdXJjZUFscmVhZHlDb25maWd1cmVkAAAAAG0AAAAAAAAADEJhZFNpZ25hdHVyZQAAAG4AAAAAAAAAFkR1cGxpY2F0ZU9yT2xkU2VxdWVuY2UAAAAAAG8AAAAAAAAAFEJhY2t3YXJkc09ic2VydmF0aW9uAAAAcAAAAAAAAAAPRnV0dXJlVGltZXN0YW1wAAAAAHEAAAAAAAAAEUJhZFRpbWVzdGFtcE9yZGVyAAAAAAAAcgAAAAAAAAAIQmFkUHJpY2UAAABzAAAAAAAAABFOb25Nb25vdG9uZVNhbXBsZQAAAAAAAHQAAAAAAAAAFE91dHNpZGVCb290c3RyYXBCYW5kAAAAdQAAAAAAAAAcUHJpY2luZ0FjdGl2YXRpb25VbmF2YWlsYWJsZQAAAHYAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAdwAAAAAAAAAKQmFkTGlzdGluZwAAAAAAeAAAAAAAAAAQUmlza1VuYXV0aG9yaXplZAAAAHkAAAAAAAAAE1Byb2ZpbGVIYXNoTWlzbWF0Y2gAAAAAegAAAAAAAAAWUHJvZmlsZUxpc3RpbmdNaXNtYXRjaAAAAAAAewAAAAAAAAATUHJvZmlsZUhhemFyZEJvdW5kcwAAAAB8AAAAAAAAAA5IYXphcmREZWNyZWFzZQAAAAAAfQAAAAAAAAAYSW52YWxpZENhbGlicmF0ZWRQcm9maWxlAAAAfgAAAAAAAAANVW5rbm93blRyYWRlcgAAAAAAAH8AAAAAAAAAElN0YWxlRXBvY2hNdXRhdGlvbgAAAAAAgAAAAAAAAAATUmVzZXJ2ZVNlZWRSZXF1aXJlZAAAAACBAAAAAAAAACBGb3JjZWRSZWR1Y3Rpb25Ob3RVc2VyU2VsZWN0YWJsZQAAAIIAAAAAAAAADFRvb01hbnlTdGVwcwAAAIMAAAAAAAAAEFNuYXBzaG90TWlzbWF0Y2gAAACEAAAAAAAAAAxSZXN0UmVqZWN0ZWQAAACFAAAAAAAAABlVbmV4cGVjdGVkQ292ZXJhZ2VGYWlsdXJlAAAAAAAAhgAAAAAAAAALQmFkUHJvcG9zYWwAAAAAhwAAAAAAAAALTm90U2l6ZURvd24AAAAAiAAAAAAAAAAORmxvb3JOb3RBY3RpdmUAAAAAAIkAAAAAAAAADUJhZFdvcmtCdWRnZXQAAAAAAACKAAAAAAAAABNTY2hlZHVsZWRIYWx0Tm90WWV0AAAAAIsAAAAAAAAACU5vdEhhbHRlZAAAAAAAAIwAAAAAAAAAFU91dGNvbWVPclByaWNlUGVuZGluZwAAAAAAAI0AAAAAAAAAFVByZXBhcmF0aW9uSW5jb21wbGV0ZQAAAAAAAI4AAAAAAAAACEJhZENodW5rAAAAjwAAAAAAAAASQ29udmVyc2lvbkRpc2FibGVkAAAAAACQAAAAAAAAABVDb252ZXJzaW9uTm90RWxpZ2libGUAAAAAAACRAAAAAAAAABxDYXNoQ2xhaW1zQ2xvc2VkQnlDb252ZXJzaW9uAAAAkgAAAAAAAAAaVW5zYWZlSW5pdGlhbENvbmZpZ3VyYXRpb24AAAAAAJMAAAAAAAAAG0ludmFsaWREZXBsb3ltZW50RGVwZW5kZW5jeQAAAACUAAAAAAAAABNTYW1lQmxvY2tCb29rU2FtcGxlAAAAAJUAAAAAAAAABUFyaXRoAAAAAAAAlgAAAAAAAAAITm9NYXJrZXQAAACXAAAAAAAAAAdOb3RMaXZlAAAAAJgAAAAAAAAACE5vdE93bmVyAAAAmQAAAAAAAAAIQm9va0Z1bGwAAACaAAAAAAAAAAdCYWRUaWNrAAAAAJsAAAAAAAAAB0JhZFNpemUAAAAAnAAAAAAAAAALQmFkTWF4RmlsbHMAAAAAnQAAAAAAAAAPUG9zdE9ubHlDcm9zc2VzAAAAAJ4AAAAAAAAACUJhZEV4cGlyeQAAAAAAAJ8AAAAAAAAAEEJhdGNoQWN0aW9uTGltaXQAAACgAAAAAAAAAA5CYXRjaFN0ZXBMaW1pdAAAAAAAoQAAAAAAAAAGRG9tYWluAAAAAACiAAAAAAAAAAZCb3VuZHMAAAAAAKMAAAAAAAAAEFByaWNlTm90SW50ZXJpb3IAAACkAAAAAAAAAAhVbnNvcnRlZAAAAKUAAAAAAAAAFFJlc2VydmF0aW9uVW5kZXJmbG93AAAApgAAAAAAAAAOWmVyb1dvcmtCdWRnZXQAAAAAAKcAAAAAAAAACkJhZE91dGNvbWUAAAAAAKgAAAAAAAAAF0NvbmZsaWN0aW5nRmluYWxPdXRjb21lAAAAAKkAAAAAAAAAFEludmFsaWRCaW5hcnlPdXRjb21lAAAAqgAAAAAAAAAPT3V0Y29tZU5vdEZpbmFsAAAAAKs="]),
      options
    );
  }

   static deploy<T = Client>(args: { vault: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    claim : this.txFromJson<Result<bigint, EngineError>>,  vault : this.txFromJson<Result<string, EngineError>>,  release : this.txFromJson<Result<null, EngineError>>,  allocate : this.txFromJson<Result<null, EngineError>>,  sample_perp : this.txFromJson<Result<boolean, EngineError>>,  claim_trader : this.txFromJson<Result<bigint, EngineError>>,  donate_reserve : this.txFromJson<Result<null, EngineError>>,  redeem_reserve : this.txFromJson<Result<bigint, EngineError>>,  reserve_notice : this.txFromJson<Result<null, EngineError>>,  withdraw_keeper : this.txFromJson<Result<bigint, EngineError>>,  allocate_reserve : this.txFromJson<Result<null, EngineError>>,  withdraw_treasury : this.txFromJson<Result<bigint, EngineError>>,  submit_observation : this.txFromJson<Result<null, EngineError>>
  };

  /** @deprecated Use fromJson instead. */
  public readonly fromJSON = this.fromJson;

}