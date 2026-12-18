import {HaltInfo, EngineError, EngineListing, OutcomeState, Progress, ContractEvent} from './types.ts';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  halt(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<HaltInfo>>;
  /**
   * Bring one account's funding and premium up to date.
   */
  touch(args: { market_id: Uint8Array; trader: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * The vault this module works on.
   */
  vault(options?: MethodOptions): Promise<AssembledTransaction<Result<string, EngineError>>>;
  settle(args: { market_id: Uint8Array; y: number }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Sweep up to `maximum` (at most 32) participants; true once all are swept.
   */
  roll_page(args: { market_id: Uint8Array; maximum: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, EngineError>>>;
  /**
   * The three rollover calls in one: begin when `expected_work` is 0, then up to `max_pages` pages of
   * 32 participants, then finish. The expected values must match the market. True when done.
   */
  roll_pages(args: { market_id: Uint8Array; expected_epoch: bigint; expected_work: number; expected_cursor: bigint; max_pages: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, EngineError>>>;
  /**
   * Reconcile accounts at the full-backing floor; returns the sweep status.
   */
  floor_sweep(args: { market_id: Uint8Array; max_accounts: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, EngineError>>>;
  listing_hash(args: { listing: EngineListing }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  create_market(args: { listing: EngineListing; listing_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  /**
   * The market's final result, for contracts that settle on it. The INVALID price is present
   * once captured.
   */
  outcome_state(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<OutcomeState>>;
  raise_hazards(args: { caller: string | Address; market_id: Uint8Array; hazard0_wad_per_day: bigint; hazard1_wad_per_day: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Close the ended epoch and start the participant sweep.
   */
  begin_rollover(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  settle_invalid(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  /**
   * Open the first epoch (governance).
   */
  activate_market(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Open the next epoch after a completed sweep.
   */
  finish_rollover(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  activate_pricing(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  clear_reduce_only(args: { caller: string | Address; market_id: Uint8Array; reason: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * Stage a risk profile for the next epoch (governance). `params` is the packed
   * `eros_risk::state::ParamsS` layout.
   */
  stage_risk_params(args: { market_id: Uint8Array; params: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  /**
   * One page of reserve preparation; true once claims are open.
   */
  finish_preparation(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, EngineError>>>;
  monitor_restricted(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  request_reduce_only(args: { caller: string | Address; market_id: Uint8Array; reason: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
  prepare_payout_chunk(args: { market_id: Uint8Array; max_accounts: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Progress, EngineError>>>;
  /**
   * Fix the INVALID settlement price once its window closed; returns (readiness, captured).
   */
  capture_invalid_price(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<[number, boolean], EngineError>>>;
  prepare_snapshot_chunk(args: { market_id: Uint8Array; max_accounts: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<Progress, EngineError>>>;
  materialize_scheduled_halt(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, EngineError>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAAAAAAAAAAAEaGFsdAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAB9AAAAAISGFsdEluZm8=", "AAAAAAAAADNCcmluZyBvbmUgYWNjb3VudCdzIGZ1bmRpbmcgYW5kIHByZW1pdW0gdXAgdG8gZGF0ZS4AAAAABXRvdWNoAAAAAAAAAgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABnRyYWRlcgAAAAAABAAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAB9UaGUgdmF1bHQgdGhpcyBtb2R1bGUgd29ya3Mgb24uAAAAAAV2YXVsdAAAAAAAAAAAAAABAAAD6QAAABMAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAAAAAAAGc2V0dGxlAAAAAAACAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAABeQAAAAAAAAQAAAABAAAAAQ==", "AAAAAAAAAElTd2VlcCB1cCB0byBgbWF4aW11bWAgKGF0IG1vc3QgMzIpIHBhcnRpY2lwYW50czsgdHJ1ZSBvbmNlIGFsbCBhcmUgc3dlcHQuAAAAAAAACXJvbGxfcGFnZQAAAAAAAAIAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAdtYXhpbXVtAAAAAAQAAAABAAAD6QAAAAEAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAALpUaGUgdGhyZWUgcm9sbG92ZXIgY2FsbHMgaW4gb25lOiBiZWdpbiB3aGVuIGBleHBlY3RlZF93b3JrYCBpcyAwLCB0aGVuIHVwIHRvIGBtYXhfcGFnZXNgIHBhZ2VzIG9mCjMyIHBhcnRpY2lwYW50cywgdGhlbiBmaW5pc2guIFRoZSBleHBlY3RlZCB2YWx1ZXMgbXVzdCBtYXRjaCB0aGUgbWFya2V0LiBUcnVlIHdoZW4gZG9uZS4AAAAAAApyb2xsX3BhZ2VzAAAAAAAFAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAOZXhwZWN0ZWRfZXBvY2gAAAAAAAYAAAAAAAAADWV4cGVjdGVkX3dvcmsAAAAAAAAEAAAAAAAAAA9leHBlY3RlZF9jdXJzb3IAAAAABgAAAAAAAAAJbWF4X3BhZ2VzAAAAAAAABAAAAAEAAAPpAAAAAQAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAEdSZWNvbmNpbGUgYWNjb3VudHMgYXQgdGhlIGZ1bGwtYmFja2luZyBmbG9vcjsgcmV0dXJucyB0aGUgc3dlZXAgc3RhdHVzLgAAAAALZmxvb3Jfc3dlZXAAAAAAAgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAADG1heF9hY2NvdW50cwAAAAYAAAABAAAD6QAAAAQAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAABQAAAAAAAAAAAAAADk1hcmtldERlcGxveWVkAAAAAAABAAAAD21hcmtldF9kZXBsb3llZAAAAAADAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAAAAAAADGxpc3RpbmdfaGFzaAAAA+4AAAAgAAAAAAAAAAAAAAALc2NoZWR1bGVkX3QAAAAABgAAAAAAAAAC", "AAAAAAAAAAAAAAAMbGlzdGluZ19oYXNoAAAAAQAAAAAAAAAHbGlzdGluZwAAAAfQAAAADUVuZ2luZUxpc3RpbmcAAAAAAAABAAAD7gAAACA=", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABXZhdWx0AAAAAAAAEwAAAAA=", "AAAAAAAAAAAAAAANY3JlYXRlX21hcmtldAAAAAAAAAIAAAAAAAAAB2xpc3RpbmcAAAAH0AAAAA1FbmdpbmVMaXN0aW5nAAAAAAAAAAAAAAxsaXN0aW5nX2hhc2gAAAPuAAAAIAAAAAA=", "AAAAAAAAAGdUaGUgbWFya2V0J3MgZmluYWwgcmVzdWx0LCBmb3IgY29udHJhY3RzIHRoYXQgc2V0dGxlIG9uIGl0LiBUaGUgSU5WQUxJRCBwcmljZSBpcyBwcmVzZW50Cm9uY2UgY2FwdHVyZWQuAAAAAA1vdXRjb21lX3N0YXRlAAAAAAAAAQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAH0AAAAAxPdXRjb21lU3RhdGU=", "AAAAAAAAAAAAAAANcmFpc2VfaGF6YXJkcwAAAAAAAAQAAAAAAAAABmNhbGxlcgAAAAAAEwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAAE2hhemFyZDBfd2FkX3Blcl9kYXkAAAAADAAAAAAAAAATaGF6YXJkMV93YWRfcGVyX2RheQAAAAAMAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAABQAAAAAAAAAAAAAAEFJvbGxvdmVyQWR2YW5jZWQAAAABAAAACHJvbGxvdmVyAAAABgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAAAAAAAAVlcG9jaAAAAAAAAAYAAAAAAAAAAAAAAAZjdXJzb3IAAAAAAAYAAAAAAAAAAAAAAAVjb3VudAAAAAAAAAYAAAAAAAAAAAAAAAVwYWdlcwAAAAAAAAQAAAAAAAAAAAAAAAljb21wbGV0ZWQAAAAAAAABAAAAAAAAAAI=", "AAAAAAAAADZDbG9zZSB0aGUgZW5kZWQgZXBvY2ggYW5kIHN0YXJ0IHRoZSBwYXJ0aWNpcGFudCBzd2VlcC4AAAAAAA5iZWdpbl9yb2xsb3ZlcgAAAAAAAQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAAAAAAAOc2V0dGxlX2ludmFsaWQAAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAE=", "AAAAAAAAACJPcGVuIHRoZSBmaXJzdCBlcG9jaCAoZ292ZXJuYW5jZSkuAAAAAAAPYWN0aXZhdGVfbWFya2V0AAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAACxPcGVuIHRoZSBuZXh0IGVwb2NoIGFmdGVyIGEgY29tcGxldGVkIHN3ZWVwLgAAAA9maW5pc2hfcm9sbG92ZXIAAAAAAQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAAAAAAAQYWN0aXZhdGVfcHJpY2luZwAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAAAAAAAARY2xlYXJfcmVkdWNlX29ubHkAAAAAAAADAAAAAAAAAAZjYWxsZXIAAAAAABMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAZyZWFzb24AAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAAHBTdGFnZSBhIHJpc2sgcHJvZmlsZSBmb3IgdGhlIG5leHQgZXBvY2ggKGdvdmVybmFuY2UpLiBgcGFyYW1zYCBpcyB0aGUgcGFja2VkCmBlcm9zX3Jpc2s6OnN0YXRlOjpQYXJhbXNTYCBsYXlvdXQuAAAAEXN0YWdlX3Jpc2tfcGFyYW1zAAAAAAAAAgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABnBhcmFtcwAAAAAADgAAAAEAAAPpAAAAAgAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAADtPbmUgcGFnZSBvZiByZXNlcnZlIHByZXBhcmF0aW9uOyB0cnVlIG9uY2UgY2xhaW1zIGFyZSBvcGVuLgAAAAASZmluaXNoX3ByZXBhcmF0aW9uAAAAAAABAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAPpAAAAAQAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAAAAAAASbW9uaXRvcl9yZXN0cmljdGVkAAAAAAABAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAAB", "AAAAAAAAAAAAAAATcmVxdWVzdF9yZWR1Y2Vfb25seQAAAAADAAAAAAAAAAZjYWxsZXIAAAAAABMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAZyZWFzb24AAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAAAAAAAAUcHJlcGFyZV9wYXlvdXRfY2h1bmsAAAACAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAMbWF4X2FjY291bnRzAAAABgAAAAEAAAPpAAAH0AAAAAhQcm9ncmVzcwAAB9AAAAALRW5naW5lRXJyb3IA", "AAAAAAAAAFdGaXggdGhlIElOVkFMSUQgc2V0dGxlbWVudCBwcmljZSBvbmNlIGl0cyB3aW5kb3cgY2xvc2VkOyByZXR1cm5zIChyZWFkaW5lc3MsIGNhcHR1cmVkKS4AAAAAFWNhcHR1cmVfaW52YWxpZF9wcmljZQAAAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAPtAAAAAgAAAAQAAAABAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAAAAAAAAAAAWcHJlcGFyZV9zbmFwc2hvdF9jaHVuawAAAAAAAgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAADG1heF9hY2NvdW50cwAAAAYAAAABAAAD6QAAB9AAAAAIUHJvZ3Jlc3MAAAfQAAAAC0VuZ2luZUVycm9yAA==", "AAAAAAAAAAAAAAAabWF0ZXJpYWxpemVfc2NoZWR1bGVkX2hhbHQAAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAACAAAH0AAAAAtFbmdpbmVFcnJvcgA=", "AAAAAQAAABJXaGF0IGEgaGFsdCBmcm96ZS4AAAAAAAAAAAAISGFsdEluZm8AAAADAAAAJlRoZSBlY29ub21pYyBoYWx0IHRpbWUgKHVuaXggc2Vjb25kcykuAAAAAAAQZWNvbm9taWNfaGFsdF9hdAAAAAYAAAAAAAAABmhhbHRlZAAAAAAAAQAAACNPcGVuIGludGVyZXN0IGF0IHRoZSBoYWx0LCBpbiBsb3RzLgAAAAAMb2lfaGFsdF9sb3RzAAAABg==", "AAAAAQAAAJFGaW5hbE91dGNvbWUgY29kZXMgaGVyZSBhcmUgdGhlIGVuZ2luZSdzICgwIHVuc2V0LCAxIE5PLCAyIFlFUywgMyBJTlZBTElEKS4KQW4gSU5WQUxJRCBvdXRjb21lIG1heSBiZSBmaW5hbCBiZWZvcmUgdGhlIHRhcmdldCBjYXB0dXJlcyBpdHMgcHJpY2UuAAAAAAAAAAAAAAxPdXRjb21lU3RhdGUAAAAEAAAAAAAAAA1maW5hbF9vdXRjb21lAAAAAAAABAAAAAAAAAAGaGFsdGVkAAAAAAABAAAAAAAAABFpbnZhbGlkX3ByaWNlX3dhZAAAAAAAA+gAAAAMAAAAAAAAAAtzbmFwc2hvdF9pZAAAAAPuAAAAIA==", "AAAAAQAAAClgSU1hcmtldENvbmZpZy5MaXN0aW5nYCwgZmllbGQgZm9yIGZpZWxkLgAAAAAAAAAAAAANRW5naW5lTGlzdGluZwAAAAAAABsAAAAAAAAAEmJvb3RzdHJhcF9iYW5kX3dhZAAAAAAADAAAAAAAAAASY2FwdHVyZV9ncmFjZV9zZWNzAAAAAAAGAAAAAAAAABBkZXBsb3ltZW50X2NhcF94AAAADAAAAAAAAAAMZGVwdGhfbl9sb3RzAAAADAAAAAAAAAAPZmFsbGJhY2tfbGlzdGVkAAAAAAEAAAAAAAAAEmZhbGxiYWNrX3ByaWNlX3dhZAAAAAAADAAAAAAAAAAPZnVuZGluZ19lbmFibGVkAAAAAAEAAAAAAAAACmdvdmVybmFuY2UAAAAAABMAAAAAAAAAEGluZGV4X3J1bGVzX2hhc2gAAAPuAAAAIAAAADFlZDI1NTE5IHB1YmxpYyBrZXkgdGhhdCBzaWducyBpbmRleCBvYnNlcnZhdGlvbnMuAAAAAAAADGluZGV4X3NpZ25lcgAAA+4AAAAgAAAAAAAAAA9pbmRleF9zb3VyY2VfaWQAAAAD7gAAACAAAAAAAAAACWxpc3RlZF9hdAAAAAAAAAYAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAABdtYXhfbGlxX2xvdHNfcGVyX2xlZGdlcgAAAAAGAAAAAAAAAA5tYXhfb3JkZXJfbG90cwAAAAAABgAAAAAAAAAObWF4X3NwcmVhZF93YWQAAAAAAAwAAAAAAAAAC21heF90cmFkZXJzAAAAAAQAAAAAAAAADm1pbl9vcmRlcl9sb3RzAAAAAAAGAAAAAAAAAAdtb25pdG9yAAAAABMAAAA0VGhlIGNvbnRyYWN0IGFsbG93ZWQgdG8gY3JlYXRlIG1hcmtldHMgKHRoZSBvcmFjbGUpLgAAAAhyZWdpc3RyeQAAABMAAAA1VGhlIGNvbnRyYWN0IGFsbG93ZWQgdG8gaGFsdCBhbmQgc2V0dGxlICh0aGUgb3JhY2xlKS4AAAAAAAAUcmVzb2x1dGlvbl9hdXRob3JpdHkAAAATAAAAAAAAAApydWxlc19oYXNoAAAAAAPuAAAAIAAAAAAAAAALc2NoZWR1bGVkX3QAAAAABgAAAAAAAAALc291cmNlX2hhc2gAAAAD7gAAACAAAAAAAAAACHRlbXBsYXRlAAAABAAAAClUaGUgY29sbGF0ZXJhbCB0b2tlbiAoYSBTRVAtNDEgY29udHJhY3QpLgAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACXZvaWRfc2VjcwAAAAAAAAY=", "AAAAAQAAABpQcm9ncmVzcyBvZiBhIGNodW5rZWQgam9iLgAAAAAAAAAAAAhQcm9ncmVzcwAAAAMAAAAAAAAABWNvdW50AAAAAAAABgAAAAAAAAAGY3Vyc29yAAAAAAAGAAAAAAAAAARkb25lAAAAAQ==", "AAAABAAAAEdUaGUgY29udHJhY3QncyBvd24gZXJyb3JzLCB0aGVuIGV2ZXJ5IGVuZ2luZSwgYm9vayBhbmQgbWF0aCBlcnJvciBuYW1lLgAAAAAAAAAAC0VuZ2luZUVycm9yAAAAAFUAAAAAAAAADFVuYXV0aG9yaXplZAAAAAEAAAAAAAAAEUludmFsaWREZXBlbmRlbmN5AAAAAAAAAgAAAAAAAAAOSW52YWxpZExpc3RpbmcAAAAAAAMAAAAAAAAADE1hcmtldEV4aXN0cwAAAAQAAAAAAAAAE0xpc3RpbmdIYXNoTWlzbWF0Y2gAAAAABQAAAAAAAAANVW5rbm93bk1hcmtldAAAAAAAAAYAAAAAAAAAD0FkZHJlc3NDb25mbGljdAAAAAAHAAAAAAAAAAhCYWRUb2tlbgAAAAgAAAAAAAAAC0JhZEFyZ3VtZW50AAAAAAkAAAAAAAAADUludmFsaWRCb3VuZHMAAAAAAAAKAAAAAAAAAA1TdGFsZVNuYXBzaG90AAAAAAAACwAAAAAAAAAPSW52YWxpZFByb2dyZXNzAAAAAAwAAAAAAAAADkV2ZW50c1Rvb0xhcmdlAAAAAAANAAAAAAAAAAhCYWRTdGF0ZQAAAGQAAAAAAAAACEJhZFVuaXRzAAAAZQAAAAAAAAAIQ292ZXJhZ2UAAABmAAAAAAAAAAhSZWplY3RlZAAAAGcAAAAAAAAABVN0YWxlAAAAAAAAaAAAAAAAAAAGTG9ja2VkAAAAAABpAAAAAAAAAA5UcmFuc2ZlckZhaWxlZAAAAAAAagAAAAAAAAALV3JvbmdNYXJrZXQAAAAAawAAAAAAAAANVW5rbm93blNvdXJjZQAAAAAAAGwAAAAAAAAAF1NvdXJjZUFscmVhZHlDb25maWd1cmVkAAAAAG0AAAAAAAAADEJhZFNpZ25hdHVyZQAAAG4AAAAAAAAAFkR1cGxpY2F0ZU9yT2xkU2VxdWVuY2UAAAAAAG8AAAAAAAAAFEJhY2t3YXJkc09ic2VydmF0aW9uAAAAcAAAAAAAAAAPRnV0dXJlVGltZXN0YW1wAAAAAHEAAAAAAAAAEUJhZFRpbWVzdGFtcE9yZGVyAAAAAAAAcgAAAAAAAAAIQmFkUHJpY2UAAABzAAAAAAAAABFOb25Nb25vdG9uZVNhbXBsZQAAAAAAAHQAAAAAAAAAFE91dHNpZGVCb290c3RyYXBCYW5kAAAAdQAAAAAAAAAcUHJpY2luZ0FjdGl2YXRpb25VbmF2YWlsYWJsZQAAAHYAAAAAAAAAEkFscmVhZHlJbml0aWFsaXplZAAAAAAAdwAAAAAAAAAKQmFkTGlzdGluZwAAAAAAeAAAAAAAAAAQUmlza1VuYXV0aG9yaXplZAAAAHkAAAAAAAAAE1Byb2ZpbGVIYXNoTWlzbWF0Y2gAAAAAegAAAAAAAAAWUHJvZmlsZUxpc3RpbmdNaXNtYXRjaAAAAAAAewAAAAAAAAATUHJvZmlsZUhhemFyZEJvdW5kcwAAAAB8AAAAAAAAAA5IYXphcmREZWNyZWFzZQAAAAAAfQAAAAAAAAAYSW52YWxpZENhbGlicmF0ZWRQcm9maWxlAAAAfgAAAAAAAAANVW5rbm93blRyYWRlcgAAAAAAAH8AAAAAAAAAElN0YWxlRXBvY2hNdXRhdGlvbgAAAAAAgAAAAAAAAAATUmVzZXJ2ZVNlZWRSZXF1aXJlZAAAAACBAAAAAAAAACBGb3JjZWRSZWR1Y3Rpb25Ob3RVc2VyU2VsZWN0YWJsZQAAAIIAAAAAAAAADFRvb01hbnlTdGVwcwAAAIMAAAAAAAAAEFNuYXBzaG90TWlzbWF0Y2gAAACEAAAAAAAAAAxSZXN0UmVqZWN0ZWQAAACFAAAAAAAAABlVbmV4cGVjdGVkQ292ZXJhZ2VGYWlsdXJlAAAAAAAAhgAAAAAAAAALQmFkUHJvcG9zYWwAAAAAhwAAAAAAAAALTm90U2l6ZURvd24AAAAAiAAAAAAAAAAORmxvb3JOb3RBY3RpdmUAAAAAAIkAAAAAAAAADUJhZFdvcmtCdWRnZXQAAAAAAACKAAAAAAAAABNTY2hlZHVsZWRIYWx0Tm90WWV0AAAAAIsAAAAAAAAACU5vdEhhbHRlZAAAAAAAAIwAAAAAAAAAFU91dGNvbWVPclByaWNlUGVuZGluZwAAAAAAAI0AAAAAAAAAFVByZXBhcmF0aW9uSW5jb21wbGV0ZQAAAAAAAI4AAAAAAAAACEJhZENodW5rAAAAjwAAAAAAAAASQ29udmVyc2lvbkRpc2FibGVkAAAAAACQAAAAAAAAABVDb252ZXJzaW9uTm90RWxpZ2libGUAAAAAAACRAAAAAAAAABxDYXNoQ2xhaW1zQ2xvc2VkQnlDb252ZXJzaW9uAAAAkgAAAAAAAAAaVW5zYWZlSW5pdGlhbENvbmZpZ3VyYXRpb24AAAAAAJMAAAAAAAAAG0ludmFsaWREZXBsb3ltZW50RGVwZW5kZW5jeQAAAACUAAAAAAAAABNTYW1lQmxvY2tCb29rU2FtcGxlAAAAAJUAAAAAAAAABUFyaXRoAAAAAAAAlgAAAAAAAAAITm9NYXJrZXQAAACXAAAAAAAAAAdOb3RMaXZlAAAAAJgAAAAAAAAACE5vdE93bmVyAAAAmQAAAAAAAAAIQm9va0Z1bGwAAACaAAAAAAAAAAdCYWRUaWNrAAAAAJsAAAAAAAAAB0JhZFNpemUAAAAAnAAAAAAAAAALQmFkTWF4RmlsbHMAAAAAnQAAAAAAAAAPUG9zdE9ubHlDcm9zc2VzAAAAAJ4AAAAAAAAACUJhZEV4cGlyeQAAAAAAAJ8AAAAAAAAAEEJhdGNoQWN0aW9uTGltaXQAAACgAAAAAAAAAA5CYXRjaFN0ZXBMaW1pdAAAAAAAoQAAAAAAAAAGRG9tYWluAAAAAACiAAAAAAAAAAZCb3VuZHMAAAAAAKMAAAAAAAAAEFByaWNlTm90SW50ZXJpb3IAAACkAAAAAAAAAAhVbnNvcnRlZAAAAKUAAAAAAAAAFFJlc2VydmF0aW9uVW5kZXJmbG93AAAApgAAAAAAAAAOWmVyb1dvcmtCdWRnZXQAAAAAAKcAAAAAAAAACkJhZE91dGNvbWUAAAAAAKgAAAAAAAAAF0NvbmZsaWN0aW5nRmluYWxPdXRjb21lAAAAAKkAAAAAAAAAFEludmFsaWRCaW5hcnlPdXRjb21lAAAAqgAAAAAAAAAPT3V0Y29tZU5vdEZpbmFsAAAAAKs="]),
      options
    );
  }

   static deploy<T = Client>(args: { vault: string | Address }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    halt : this.txFromJson<HaltInfo>,  touch : this.txFromJson<Result<null, EngineError>>,  vault : this.txFromJson<Result<string, EngineError>>,  settle : this.txFromJson<boolean>,  roll_page : this.txFromJson<Result<boolean, EngineError>>,  roll_pages : this.txFromJson<Result<boolean, EngineError>>,  floor_sweep : this.txFromJson<Result<number, EngineError>>,  listing_hash : this.txFromJson<Uint8Array>,  create_market : this.txFromJson<void>,  outcome_state : this.txFromJson<OutcomeState>,  raise_hazards : this.txFromJson<Result<null, EngineError>>,  begin_rollover : this.txFromJson<Result<null, EngineError>>,  settle_invalid : this.txFromJson<boolean>,  activate_market : this.txFromJson<Result<null, EngineError>>,  finish_rollover : this.txFromJson<Result<null, EngineError>>,  activate_pricing : this.txFromJson<Result<null, EngineError>>,  clear_reduce_only : this.txFromJson<Result<null, EngineError>>,  stage_risk_params : this.txFromJson<Result<null, EngineError>>,  finish_preparation : this.txFromJson<Result<boolean, EngineError>>,  monitor_restricted : this.txFromJson<boolean>,  request_reduce_only : this.txFromJson<Result<null, EngineError>>,  prepare_payout_chunk : this.txFromJson<Result<Progress, EngineError>>,  capture_invalid_price : this.txFromJson<Result<[number, boolean], EngineError>>,  prepare_snapshot_chunk : this.txFromJson<Result<Progress, EngineError>>,  materialize_scheduled_halt : this.txFromJson<Result<null, EngineError>>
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
   * Build a topics filter row for the "MarketDeployed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  marketDeployedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("MarketDeployed", topicValues);
  }
  /**
   * Build a topics filter row for the "RolloverAdvanced" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  rolloverAdvancedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("RolloverAdvanced", topicValues);
  }
}