import {Key, Commit, Global, VaultTotals, EngineError, VaultBalance, ContractEvent} from './types.ts';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  load(args: { keys: Array<Key> }, options?: MethodOptions): Promise<AssembledTransaction<Array<Uint8Array | null>>>;
  commit(args: { module: string | Address; c: Commit }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  config(options?: MethodOptions): Promise<AssembledTransaction<Global>>;
  totals(options?: MethodOptions): Promise<AssembledTransaction<Result<VaultTotals, EngineError>>>;
  /**
   * Free balance and fee escrow of `owner`.
   */
  balance(args: { owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<VaultBalance, EngineError>>>;
  /**
   * Move `atoms` from `owner` into the vault as free balance.
   */
  deposit(args: { owner: string | Address; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  modules(options?: MethodOptions): Promise<AssembledTransaction<Array<string>>>;
  /**
   * Replace this contract's code (governance).
   */
  upgrade(args: { wasm_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Backstop atoms earmarked to a market.
   */
  backstop(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  /**
   * Pay `atoms` of `owner`'s free balance out.
   */
  withdraw(args: { owner: string | Address; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Pin the module contracts that may change market state (governance). Replacing a module is
   * how the engine is upgraded. Each must be a contract deployed for this vault, which
   * catches a mistyped address; what the code does is for governance to verify.
   */
  set_modules(args: { modules: Array<string | Address> }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Earmark backstop funds to a market (the backstop allocator).
   */
  backstop_fund(args: { market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Whole atoms of `owner`'s fee escrow to their free balance; returns the atoms.
   */
  withdraw_fees(args: { owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, EngineError>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAEbG9hZAAAAAEAAAAAAAAABGtleXMAAAPqAAAH0AAAAANLZXkAAAAAAQAAA+oAAAPoAAAADg==", "AAAAAAAAAAAAAAAGY29tbWl0AAAAAAACAAAAAAAAAAZtb2R1bGUAAAAAABMAAAAAAAAAAWMAAAAAAAfQAAAABkNvbW1pdAAAAAAAAA==", "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGR2xvYmFsAAA=", "AAAAAAAAAAAAAAAGdG90YWxzAAAAAAAAAAAAAQAAA+kAAAfQAAAAC1ZhdWx0VG90YWxzAAAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAACdGcmVlIGJhbGFuY2UgYW5kIGZlZSBlc2Nyb3cgb2YgYG93bmVyYC4AAAAAB2JhbGFuY2UAAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAA+kAAAfQAAAADFZhdWx0QmFsYW5jZQAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAADlNb3ZlIGBhdG9tc2AgZnJvbSBgb3duZXJgIGludG8gdGhlIHZhdWx0IGFzIGZyZWUgYmFsYW5jZS4AAAAAAAAHZGVwb3NpdAAAAAACAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAABWF0b21zAAAAAAAACwAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAAAAAAAHbW9kdWxlcwAAAAAAAAAAAQAAA+oAAAAT", "AAAAAAAAACpSZXBsYWNlIHRoaXMgY29udHJhY3QncyBjb2RlIChnb3Zlcm5hbmNlKS4AAAAAAAd1cGdyYWRlAAAAAAEAAAAAAAAACXdhc21faGFzaAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAACVCYWNrc3RvcCBhdG9tcyBlYXJtYXJrZWQgdG8gYSBtYXJrZXQuAAAAAAAACGJhY2tzdG9wAAAAAQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAACw==", "AAAAAAAAACpQYXkgYGF0b21zYCBvZiBgb3duZXJgJ3MgZnJlZSBiYWxhbmNlIG91dC4AAAAAAAh3aXRoZHJhdwAAAAIAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAFYXRvbXMAAAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAABQAAAAAAAAAAAAAACk1vZHVsZXNTZXQAAAAAAAEAAAAHbW9kdWxlcwAAAAABAAAAAAAAAAdtb2R1bGVzAAAAA+oAAAATAAAAAAAAAAI=", "AAAABQAAALBFdmVyeSBlbmdpbmUgZXZlbnQgb2Ygb25lIGNhbGwsIGluIG9yZGVyLCBpbiB0aGUgbGF5b3V0IG9mIGBjbGllbnRzL3NyYy9lbmdpbmUtZXZlbnRzLmpzb25gLgpPbmUgYmF0Y2ggcGVyIGNhbGwga2VlcHMgYSBmdWxsIGJvb2sgc3dlZXAgaW5zaWRlIHRoZSBuZXR3b3JrJ3MgMTYgS2lCIGV2ZW50IGxpbWl0LgAAAAAAAAAMRW5naW5lRXZlbnRzAAAAAQAAAAZlbmdpbmUAAAAAAAIAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAGZXZlbnRzAAAAAAAOAAAAAAAAAAI=", "AAAAAAAAAPhQaW4gdGhlIG1vZHVsZSBjb250cmFjdHMgdGhhdCBtYXkgY2hhbmdlIG1hcmtldCBzdGF0ZSAoZ292ZXJuYW5jZSkuIFJlcGxhY2luZyBhIG1vZHVsZSBpcwpob3cgdGhlIGVuZ2luZSBpcyB1cGdyYWRlZC4gRWFjaCBtdXN0IGJlIGEgY29udHJhY3QgZGVwbG95ZWQgZm9yIHRoaXMgdmF1bHQsIHdoaWNoCmNhdGNoZXMgYSBtaXN0eXBlZCBhZGRyZXNzOyB3aGF0IHRoZSBjb2RlIGRvZXMgaXMgZm9yIGdvdmVybmFuY2UgdG8gdmVyaWZ5LgAAAAtzZXRfbW9kdWxlcwAAAAABAAAAAAAAAAdtb2R1bGVzAAAAA+oAAAATAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAABQAAAAAAAAAAAAAADkJhY2tzdG9wRnVuZGVkAAAAAAABAAAACGJhY2tzdG9wAAAAAwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAAAAAAAAVhdG9tcwAAAAAAAAsAAAAAAAAAAAAAAA9lYXJtYXJrZWRfYXRvbXMAAAAACwAAAAAAAAAC", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAcAAAAAAAAACmdvdmVybmFuY2UAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAIdHJlYXN1cnkAAAATAAAAAAAAAAhyZWdpc3RyeQAAABMAAAAAAAAAFHJlc29sdXRpb25fYXV0aG9yaXR5AAAAEwAAAAAAAAASYmFja3N0b3BfYWxsb2NhdG9yAAAAAAATAAAAAAAAAA9wcmljaW5nX3Byb2ZpbGUAAAAABAAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAADxFYXJtYXJrIGJhY2tzdG9wIGZ1bmRzIHRvIGEgbWFya2V0ICh0aGUgYmFja3N0b3AgYWxsb2NhdG9yKS4AAAANYmFja3N0b3BfZnVuZAAAAAAAAAIAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAVhdG9tcwAAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAE1XaG9sZSBhdG9tcyBvZiBgb3duZXJgJ3MgZmVlIGVzY3JvdyB0byB0aGVpciBmcmVlIGJhbGFuY2U7IHJldHVybnMgdGhlIGF0b21zLgAAAAAAAA13aXRoZHJhd19mZWVzAAAAAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAA+kAAAALAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAQAAAEJWYXVsdCB0b3RhbHM6IHRva2VucyBoZWxkIGFyZSBhdCBsZWFzdCBgcmVjb2duaXplZF9hdG9tcyAqIHNjYWxlYC4AAAAAAAAAAAALVmF1bHRUb3RhbHMAAAAAAgAAAAAAAAAQcmVjb2duaXplZF9hdG9tcwAAAAsAAAAAAAAAEnRvdGFsX2ZlZV9lc2Nyb3dfcQAAAAAADA==", "AAAAAQAAACBBbiBvd25lcidzIGdsb2JhbCB2YXVsdCBiYWxhbmNlLgAAAAAAAAAMVmF1bHRCYWxhbmNlAAAAAgAAAAAAAAAMZmVlX2VzY3Jvd19xAAAADAAAAAAAAAAKZnJlZV9hdG9tcwAAAAAACw==", "AAAAAgAAAExWYXVsdCBlbnRyaWVzLiBWYWx1ZXMgYXJlIG9wYXF1ZSBieXRlcyBpbiB0aGUgbGF5b3V0cyBvZiBgZXJvc19yaXNrOjpzdGF0ZWAuAAAAAAAAAANLZXkAAAAADAAAAAAAAAAVSW5zdGFuY2U6IFtgR2xvYmFsYF0uAAAAAAAABkdsb2JhbAAAAAAAAAAAADFJbnN0YW5jZTogdGhlIG1vZHVsZSBjb250cmFjdHMgYWxsb3dlZCB0byBjb21taXQuAAAAAAAAB01vZHVsZXMAAAAAAAAAAA1WYXVsdCB0b3RhbHMuAAAAAAAABVZhdWx0AAAAAAAAAQAAAChPbmUgb3duZXIncyBmcmVlIGJhbGFuY2UgYW5kIGZlZSBlc2Nyb3cuAAAABUZ1bmRzAAAAAAAAAQAAA+4AAAAgAAAAAQAAACxUaGUgYWRkcmVzcyBhIDMyLWJ5dGUgZW5naW5lIGtleSBzdGFuZHMgZm9yLgAAAANXaG8AAAAAAQAAA+4AAAAgAAAAAQAAAAAAAAAGQ29uZmlnAAAAAAABAAAD7gAAACAAAAABAAAAAAAAAARDb3JlAAAAAQAAA+4AAAAgAAAAAQAAAAAAAAAIQm9va0hlYWQAAAABAAAD7gAAACAAAAABAAAAFihtYXJrZXQsIHRhYmxlLCBwYWdlKS4AAAAAAARQYWdlAAAAAwAAA+4AAAAgAAAABAAAAAQAAAABAAAAMShtYXJrZXQsIG93bmVyKSAtPiB0cmFkZXIgcm93LCB1MzIgbGl0dGxlLWVuZGlhbi4AAAAAAAAGVHJhZGVyAAAAAAACAAAD7gAAACAAAAPuAAAAIAAAAAEAAAAaKG1hcmtldCwga2VlcGVyKSAtPiBmZWUgUS4AAAAAAAZLZWVwZXIAAAAAAAIAAAPuAAAAIAAAA+4AAAAgAAAAAQAAACVCYWNrc3RvcCBhdG9tcyBlYXJtYXJrZWQgdG8gYSBtYXJrZXQuAAAAAAAACEJhY2tzdG9wAAAAAQAAA+4AAAAg", "AAAAAQAAAAAAAAAAAAAABVdyaXRlAAAAAAAAAgAAAAAAAAADa2V5AAAAB9AAAAADS2V5AAAAAAAAAAAFdmFsdWUAAAAAAAAO", "AAAAAQAAACNFdmVyeXRoaW5nIG9uZSBtb2R1bGUgY2FsbCBjaGFuZ2VzLgAAAAAAAAAABkNvbW1pdAAAAAAABQAAAEpFbmdpbmUgZXZlbnRzIGluIG9yZGVyLCBpbiB0aGUgbGF5b3V0IG9mIGBjbGllbnRzL3NyYy9lbmdpbmUtZXZlbnRzLmpzb25gLgAAAAAABmV2ZW50cwAAAAAADgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAAB3BheW91dHMAAAAD6gAAB9AAAAAGUGF5b3V0AAAAAABMQWRkcmVzc2VzIHRoYXQgYXV0aG9yaXplZCB0aGUgY2FsbDsgdGhlIHZhdWx0IGJpbmRzIHRoZWlyIGtleXMgb24gZmlyc3QgdXNlLgAAAAdzaWduZXJzAAAAA+oAAAATAAAAAAAAAAZ3cml0ZXMAAAAAA+oAAAfQAAAABVdyaXRlAAAA", "AAAAAQAAADpEZXBsb3ltZW50IGNvbnN0YW50cywgc2V0IG9uY2UgYnkgdGhlIHZhdWx0J3MgY29uc3RydWN0b3IuAAAAAAAAAAAABkdsb2JhbAAAAAAACAAAAAAAAAASYmFja3N0b3BfYWxsb2NhdG9yAAAAAAATAAAAAAAAAApnb3Zlcm5hbmNlAAAAAAATAAAAM2BQcmljaW5nUHJvZmlsZWAgY29kZTogMCBQcm9kdWN0aW9uLCAxIEZhc3RUZXN0bmV0LgAAAAAPcHJpY2luZ19wcm9maWxlAAAAAAQAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAUcmVzb2x1dGlvbl9hdXRob3JpdHkAAAATAAAAMVRva2VuIHVuaXRzIHBlciBlbmdpbmUgYXRvbTogYDEwXihkZWNpbWFscyAtIDYpYC4AAAAAAAAFc2NhbGUAAAAAAAALAAAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACHRyZWFzdXJ5AAAAEw==", "AAAAAQAAAC9BIHRva2VuIHBheW91dCB0byB0aGUgYWRkcmVzcyBib3VuZCB0byBgb3duZXJgLgAAAAAAAAAABlBheW91dAAAAAAAAgAAAAAAAAAFYXRvbXMAAAAAAAALAAAAAAAAAAVvd25lcgAAAAAAA+4AAAAg", "AAAABAAAAEdUaGUgY29udHJhY3QncyBvd24gZXJyb3JzLCB0aGVuIGV2ZXJ5IGVuZ2luZSwgYm9vayBhbmQgbWF0aCBlcnJvciBuYW1lLgAAAAAAAAAAC0VuZ2luZUVycm9yAAAAAFUAAAAAAAAADFVuYXV0aG9yaXplZAAAAAEAAAAAAAAAEUludmFsaWREZXBlbmRlbmN5AAAAAAAAAgAAAAAAAAAOSW52YWxpZExpc3RpbmcAAAAAAAMAAAAAAAAADE1hcmtldEV4aXN0cwAAAAQAAAAAAAAAE0xpc3RpbmdIYXNoTWlzbWF0Y2gAAAAABQAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAAAYAAAAAAAAAD0FkZHJlc3NDb25mbGljdAAAAAAHAAAAAAAAAAhCYWRUb2tlbgAAAAgAAAAAAAAAC0JhZEFyZ3VtZW50AAAAAAkAAAAAAAAADUludmFsaWRCb3VuZHMAAAAAAAAKAAAAAAAAAA1TdGFsZVNuYXBzaG90AAAAAAAACwAAAAAAAAAPSW52YWxpZFByb2dyZXNzAAAAAAwAAAAAAAAADkV2ZW50c1Rvb0xhcmdlAAAAAAANAAAAAAAAAAhCYWRTdGF0ZQAAAGQAAAAAAAAACEJhZFVuaXRzAAAAZQAAAAAAAAAIQ292ZXJhZ2UAAABmAAAAAAAAAAhSZWplY3RlZAAAAGcAAAAAAAAABVN0YWxlAAAAAAAAaAAAAAAAAAAGTG9ja2VkAAAAAABpAAAAAAAAAA5UcmFuc2ZlckZhaWxlZAAAAAAAagAAAAAAAAALV3JvbmdNYXJrZXQAAAAAawAAAAAAAAANVW5rbm93blNvdXJjZQAAAAAAAGwAAAAAAAAAF1NvdXJjZUFscmVhZHlDb25maWd1cmVkAAAAAG0AAAAAAAAADEJhZFNpZ25hdHVyZQAAAG4AAAAAAAAAFkR1cGxpY2F0ZU9yT2xkU2VxdWVuY2UAAAAAAG8AAAAAAAAAFEJhY2t3YXJkc09ic2VydmF0aW9uAAAAcAAAAAAAAAAPRnV0dXJlVGltZXN0YW1wAAAAAHEAAAAAAAAAEUJhZFRpbWVzdGFtcE9yZGVyAAAAAAAAcgAAAAAAAAAIQmFkUHJpY2UAAABzAAAAAAAAABFOb25Nb25vdG9uZVNhbXBsZQAAAAAAAHQAAAAAAAAAFE91dHNpZGVCb290c3RyYXBCYW5kAAAAdQAAAAAAAAAcUHJpY2luZ0FjdGl2YXRpb25VbmF2YWlsYWJsZQAAAHYAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAdwAAAAAAAAAKQmFkTGlzdGluZwAAAAAAeAAAAAAAAAAQUmlza1VuYXV0aG9yaXplZAAAAHkAAAAAAAAAE1Byb2ZpbGVIYXNoTWlzbWF0Y2gAAAAAegAAAAAAAAAWUHJvZmlsZUxpc3RpbmdNaXNtYXRjaAAAAAAAewAAAAAAAAATUHJvZmlsZUhhemFyZEJvdW5kcwAAAAB8AAAAAAAAAA5IYXphcmREZWNyZWFzZQAAAAAAfQAAAAAAAAAYSW52YWxpZENhbGlicmF0ZWRQcm9maWxlAAAAfgAAAAAAAAANVW5rbm93blRyYWRlcgAAAAAAAH8AAAAAAAAAElN0YWxlRXBvY2hNdXRhdGlvbgAAAAAAgAAAAAAAAAATUmVzZXJ2ZVNlZWRSZXF1aXJlZAAAAACBAAAAAAAAACBGb3JjZWRSZWR1Y3Rpb25Ob3RVc2VyU2VsZWN0YWJsZQAAAIIAAAAAAAAADFRvb01hbnlTdGVwcwAAAIMAAAAAAAAAEFNuYXBzaG90TWlzbWF0Y2gAAACEAAAAAAAAAAxSZXN0UmVqZWN0ZWQAAACFAAAAAAAAABlVbmV4cGVjdGVkQ292ZXJhZ2VGYWlsdXJlAAAAAAAAhgAAAAAAAAALQmFkUHJvcG9zYWwAAAAAhwAAAAAAAAALTm90U2l6ZURvd24AAAAAiAAAAAAAAAAORmxvb3JOb3RBY3RpdmUAAAAAAIkAAAAAAAAADUJhZFdvcmtCdWRnZXQAAAAAAACKAAAAAAAAABNTY2hlZHVsZWRIYWx0Tm90WWV0AAAAAIsAAAAAAAAACU5vdEhhbHRlZAAAAAAAAIwAAAAAAAAAFU91dGNvbWVPclByaWNlUGVuZGluZwAAAAAAAI0AAAAAAAAAFVByZXBhcmF0aW9uSW5jb21wbGV0ZQAAAAAAAI4AAAAAAAAACEJhZENodW5rAAAAjwAAAAAAAAASQ29udmVyc2lvbkRpc2FibGVkAAAAAACQAAAAAAAAABVDb252ZXJzaW9uTm90RWxpZ2libGUAAAAAAACRAAAAAAAAABxDYXNoQ2xhaW1zQ2xvc2VkQnlDb252ZXJzaW9uAAAAkgAAAAAAAAAaVW5zYWZlSW5pdGlhbENvbmZpZ3VyYXRpb24AAAAAAJMAAAAAAAAAG0ludmFsaWREZXBsb3ltZW50RGVwZW5kZW5jeQAAAACUAAAAAAAAABNTYW1lQmxvY2tCb29rU2FtcGxlAAAAAJUAAAAAAAAABUFyaXRoAAAAAAAAlgAAAAAAAAAITm9NYXJrZXQAAACXAAAAAAAAAAdOb3RMaXZlAAAAAJgAAAAAAAAACE5vdE93bmVyAAAAmQAAAAAAAAAIQm9va0Z1bGwAAACaAAAAAAAAAAdCYWRUaWNrAAAAAJsAAAAAAAAAB0JhZFNpemUAAAAAnAAAAAAAAAALQmFkTWF4RmlsbHMAAAAAnQAAAAAAAAAPUG9zdE9ubHlDcm9zc2VzAAAAAJ4AAAAAAAAACUJhZEV4cGlyeQAAAAAAAJ8AAAAAAAAAEEJhdGNoQWN0aW9uTGltaXQAAACgAAAAAAAAAA5CYXRjaFN0ZXBMaW1pdAAAAAAAoQAAAAAAAAAGRG9tYWluAAAAAACiAAAAAAAAAAZCb3VuZHMAAAAAAKMAAAAAAAAAEFByaWNlTm90SW50ZXJpb3IAAACkAAAAAAAAAAhVbnNvcnRlZAAAAKUAAAAAAAAAFFJlc2VydmF0aW9uVW5kZXJmbG93AAAApgAAAAAAAAAOWmVyb1dvcmtCdWRnZXQAAAAAAKcAAAAAAAAACkJhZE91dGNvbWUAAAAAAKgAAAAAAAAAF0NvbmZsaWN0aW5nRmluYWxPdXRjb21lAAAAAKkAAAAAAAAAFEludmFsaWRCaW5hcnlPdXRjb21lAAAAqgAAAAAAAAAPT3V0Y29tZU5vdEZpbmFsAAAAAKs="]),
      options
    );
  }

   static deploy<T = Client>(args: { governance: string | Address; token: string | Address; treasury: string | Address; registry: string | Address; resolution_authority: string | Address; backstop_allocator: string | Address; pricing_profile: number }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    load : this.txFromJson<Array<Uint8Array | null>>,  commit : this.txFromJson<void>,  config : this.txFromJson<Global>,  totals : this.txFromJson<Result<VaultTotals, EngineError>>,  balance : this.txFromJson<Result<VaultBalance, EngineError>>,  deposit : this.txFromJson<Result<null, EngineError>>,  modules : this.txFromJson<Array<string>>,  upgrade : this.txFromJson<Result<null, EngineError>>,  backstop : this.txFromJson<bigint>,  withdraw : this.txFromJson<Result<null, EngineError>>,  set_modules : this.txFromJson<Result<null, EngineError>>,  backstop_fund : this.txFromJson<Result<null, EngineError>>,  withdraw_fees : this.txFromJson<Result<bigint, EngineError>>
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
   * Build a topics filter row for the "ModulesSet" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  modulesSetEventFilter(): string[] {
    return this.spec.eventTopicFilter("ModulesSet");
  }
  /**
   * Build a topics filter row for the "EngineEvents" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  engineEventsEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("EngineEvents", topicValues);
  }
  /**
   * Build a topics filter row for the "BackstopFunded" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  backstopFundedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("BackstopFunded", topicValues);
  }
}