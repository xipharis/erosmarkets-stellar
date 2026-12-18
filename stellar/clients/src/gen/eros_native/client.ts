import {Config, Error, Init, OrderInfo, Top, SpotOrder, HaltInfo, Spot, EngineListing, OutcomeState, TokenInfo, OutcomeVault, SpotTotals, SpotAccount, ContractEvent} from './types.ts';
import {Result, Spec, AssembledTransaction, Client as ContractClient, ClientOptions as ContractClientOptions, MethodOptions, ExternalExecutableRef} from '@stellar/stellar-sdk/contract';
import {Address, xdr} from '@stellar/stellar-sdk';

export interface Client {
  config(options?: MethodOptions): Promise<AssembledTransaction<Result<Config, Error>>>;
  order(args: { market_id: Uint8Array; yes: boolean; order_id: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<OrderInfo | null, Error>>>;
  /**
   * Reclaim a dead slot after expiry, cancel-all, or halt. No caller can
   * cancel another trader's executable order or redirect their funds.
   */
  prune(args: { market_id: Uint8Array; yes: boolean; order_id: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  cancel(args: { owner: string | Address; market_id: Uint8Array; yes: boolean; order_id: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  cancel_all(args: { owner: string | Address; market_id: Uint8Array; yes: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  best_prices(args: { market_id: Uint8Array; yes: boolean }, options?: MethodOptions): Promise<AssembledTransaction<Result<Top, Error>>>;
  place_order(args: { owner: string | Address; market_id: Uint8Array; order: SpotOrder }, options?: MethodOptions): Promise<AssembledTransaction<Result<number, Error>>>;
  /**
   * Up to 24 orders in FIFO order, including stale rows flagged by current.
   */
  level_orders(args: { market_id: Uint8Array; yes: boolean; bids: boolean; tick: number; after: number }, options?: MethodOptions): Promise<AssembledTransaction<Result<Array<OrderInfo>, Error>>>;
  halt(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<HaltInfo>>;
  spot(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<Spot, Error>>>;
  settle(args: { market_id: Uint8Array; y: number }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  listing_hash(args: { listing: EngineListing }, options?: MethodOptions): Promise<AssembledTransaction<Uint8Array>>;
  create_market(args: { listing: EngineListing; listing_hash: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  outcome_state(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<OutcomeState>>;
  settle_invalid(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  monitor_restricted(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<boolean>>;
  materialize_scheduled_halt(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<HaltInfo, Error>>>;
  burn(args: { from: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  mint(args: { to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  name(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  symbol(options?: MethodOptions): Promise<AssembledTransaction<string>>;
  approve(args: { from: string | Address; spender: string | Address; amount: bigint; live_until_ledger: number }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  balance(args: { id: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  decimals(options?: MethodOptions): Promise<AssembledTransaction<number>>;
  transfer(args: { from: string | Address; to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  allowance(args: { from: string | Address; spender: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<bigint>>;
  burn_from(args: { spender: string | Address; from: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  token_info(options?: MethodOptions): Promise<AssembledTransaction<Result<TokenInfo, Error>>>;
  total_supply(options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  transfer_from(args: { spender: string | Address; from: string | Address; to: string | Address; amount: bigint }, options?: MethodOptions): Promise<AssembledTransaction<void>>;
  merge(args: { market_id: Uint8Array; owner: string | Address; receiver: string | Address; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  split(args: { market_id: Uint8Array; owner: string | Address; receiver: string | Address; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  vault(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<OutcomeVault, Error>>>;
  redeem(args: { market_id: Uint8Array; owner: string | Address; receiver: string | Address; yes_atoms: bigint; no_atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  bind_market(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<string, Error>>>;
  sync_resolution(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  view_redeem_value(args: { market_id: Uint8Array; yes_atoms: bigint; no_atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  view_issuance_open(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<boolean, Error>>>;
  create_outcome_vault(args: { market_id: Uint8Array; rules_hash: Uint8Array; scheduled_t: bigint; issuance_cap: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<OutcomeVault, Error>>>;
  /**
   * Anyone can pay the owner. Retire both book epochs first, so orders
   * cannot reserve funds forever or release them twice after finality.
   */
  claim(args: { market_id: Uint8Array; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<bigint, Error>>>;
  totals(args: { market_id: Uint8Array }, options?: MethodOptions): Promise<AssembledTransaction<Result<SpotTotals, Error>>>;
  account(args: { market_id: Uint8Array; owner: string | Address }, options?: MethodOptions): Promise<AssembledTransaction<Result<SpotAccount, Error>>>;
  deposit(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  withdraw(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  merge_sets(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  split_sets(args: { owner: string | Address; market_id: Uint8Array; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
  transfer_shares(args: { owner: string | Address; receiver: string | Address; market_id: Uint8Array; yes: boolean; atoms: bigint }, options?: MethodOptions): Promise<AssembledTransaction<Result<null, Error>>>;
}

export class Client extends ContractClient {
  constructor(public readonly options: ContractClientOptions) {
    super(
      new Spec(["AAAAAgAAAAAAAAAAAAAABEluaXQAAAACAAAAAQAAAENHb3Zlcm5hbmNlLCB0cnVzdGVkIG9yYWNsZSAocmVnaXN0cnkgYW5kIHJlc29sdmVyKSwgY29sbGF0ZXJhbCBTQUMuAAAAAAVWYXVsdAAAAAAAAAMAAAATAAAAEwAAABMAAAABAAAAPUlzc3VpbmcgdmF1bHQsIG1hcmtldCBpZCwgdHJ1ZSBmb3IgWUVTLiBDcmVhdGVkIGJ5IHRoZSB2YXVsdC4AAAAAAAAHT3V0Y29tZQAAAAADAAAAEwAAA+4AAAAgAAAAAQ==", "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAKQAAAAAAAAAJQmFkQ29uZmlnAAAAAAAAAQAAAAAAAAAMQWxyZWFkeUJvdW5kAAAAAgAAAAAAAAAITm90Qm91bmQAAAADAAAAAAAAAAlOb3RMaXN0ZWQAAAAAAAAEAAAAAAAAAA9CaW5kaW5nTWlzbWF0Y2gAAAAABQAAAAAAAAAOSXNzdWFuY2VDbG9zZWQAAAAAAAYAAAAAAAAAC0NhcEV4Y2VlZGVkAAAAAAcAAAAAAAAAClplcm9BbW91bnQAAAAAAAgAAAAAAAAACFJlc29sdmVkAAAACQAAAAAAAAALTm90UmVzb2x2ZWQAAAAACgAAAAAAAAATRmluYWxpdHlOb3RBY2NlcHRlZAAAAAALAAAAAAAAABNJbnZhbGlkUHJpY2VQZW5kaW5nAAAAAAwAAAAAAAAAEkJhZFNldHRsZW1lbnRQcmljZQAAAAAADQAAAAAAAAAKQmFkTGlzdGluZwAAAAAADgAAAAAAAAAKQmFkT3V0Y29tZQAAAAAADwAAAAAAAAAXQ29uZmxpY3RpbmdGaW5hbE91dGNvbWUAAAAAEAAAAAAAAAATU2NoZWR1bGVkSGFsdE5vdFlldAAAAAARAAAAAAAAAAxNYXJrZXRFeGlzdHMAAAASAAAAAAAAAAhPdmVyZmxvdwAAABMAAAAAAAAAC0JhZERlY2ltYWxzAAAAABQAAAAAAAAAD0luZXhhY3RUcmFuc2ZlcgAAAAAVAAAAAAAAAAtWYXVsdEV4aXN0cwAAAAAWAAAAAAAAAAdOb1ZhdWx0AAAAABcAAAAAAAAADVdyb25nSW5zdGFuY2UAAAAAAAAYAAAAAAAAAAlCYWRBbW91bnQAAAAAAAAZAAAAAAAAABNJbnN1ZmZpY2llbnRCYWxhbmNlAAAAABoAAAAAAAAAFUluc3VmZmljaWVudEFsbG93YW5jZQAAAAAAABsAAAAAAAAACUJhZEV4cGlyeQAAAAAAABwAAAAAAAAADEJhZFJlY2lwaWVudAAAAB0AAAAAAAAADVRyYWRpbmdDbG9zZWQAAAAAAAAeAAAAAAAAAAdOb3RMaXZlAAAAAB8AAAAAAAAACE5vdE93bmVyAAAAIAAAAAAAAAAIQm9va0Z1bGwAAAAhAAAAAAAAAAdCYWRUaWNrAAAAACIAAAAAAAAAB0JhZFNpemUAAAAAIwAAAAAAAAALQmFkTWF4RmlsbHMAAAAAJAAAAAAAAAAPUG9zdE9ubHlDcm9zc2VzAAAAACUAAAAAAAAADEJhZE9yZGVyS2luZAAAACYAAAAAAAAACU5vQWNjb3VudAAAAAAAACcAAAAAAAAADkFscmVhZHlDbGFpbWVkAAAAAAAoAAAAAAAAAA1Cb29rSW52YXJpYW50AAAAAAAAKQ==", "AAAAAAAAAAAAAAAGY29uZmlnAAAAAAAAAAAAAQAAA+kAAAfQAAAABkNvbmZpZwAAAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAABAAAAAAAAAAKZ292ZXJuYW5jZQAAAAAAEwAAAAAAAAAGb3JhY2xlAAAAAAATAAAAAAAAAAVzY2FsZQAAAAAAAAsAAAAAAAAABXRva2VuAAAAAAAAEw==", "AAAAAQAAAAAAAAAAAAAACVRva2VuSW5mbwAAAAAAAAMAAAAAAAAABmlzc3VlcgAAAAAAEwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAAA3llcwAAAAAB", "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABGluaXQAAAfQAAAABEluaXQAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAQAAAAAAAAAAAAAAA1RvcAAAAAAGAAAAAAAAAAhhc2tfbG90cwAAAAoAAAAAAAAACGFza190aWNrAAAABAAAAAAAAAAIYmlkX2xvdHMAAAAKAAAAAAAAAAhiaWRfdGljawAAAAQAAABERmFsc2UgaWYgdGhlIGJvdW5kZWQgc2NhbiBkaWQgbm90IHJlYWNoIHRoZSBlbmQgb2YgYm90aCBiZXN0IGxldmVscy4AAAAIY29tcGxldGUAAAABAAAAPUZpcnN0IGV4cGlyZWQgb3IgaW52YWxpZGF0ZWQgb3JkZXIgc2Vlbi4gQW55b25lIGNhbiBwcnVuZSBpdC4AAAAAAAAIc3RhbGVfaWQAAAAE", "AAAAAAAAAAAAAAAFb3JkZXIAAAAAAAADAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAADeWVzAAAAAAEAAAAAAAAACG9yZGVyX2lkAAAABAAAAAEAAAPpAAAD6AAAB9AAAAAJT3JkZXJJbmZvAAAAAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAIZSZWNsYWltIGEgZGVhZCBzbG90IGFmdGVyIGV4cGlyeSwgY2FuY2VsLWFsbCwgb3IgaGFsdC4gTm8gY2FsbGVyIGNhbgpjYW5jZWwgYW5vdGhlciB0cmFkZXIncyBleGVjdXRhYmxlIG9yZGVyIG9yIHJlZGlyZWN0IHRoZWlyIGZ1bmRzLgAAAAAABXBydW5lAAAAAAAAAwAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAAA3llcwAAAAABAAAAAAAAAAhvcmRlcl9pZAAAAAQAAAABAAAD6QAAAAEAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAGY2FuY2VsAAAAAAAEAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAN5ZXMAAAAAAQAAAAAAAAAIb3JkZXJfaWQAAAAEAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAQAAAAAAAAAAAAAACU9yZGVySW5mbwAAAAAAAAcAAAAAAAAAB2N1cnJlbnQAAAAAAQAAAAAAAAANZXhwaXJ5X2xlZGdlcgAAAAAAAAYAAAAAAAAAAmlkAAAAAAAEAAAAAAAAAAZpc19idXkAAAAAAAEAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAEc2l6ZQAAAAYAAAAAAAAABHRpY2sAAAAE", "AAAAAQAAAAAAAAAAAAAACVNwb3RPcmRlcgAAAAAAAAcAAAAeSW5jbHVzaXZlLCB6ZXJvIGZvciBubyBleHBpcnkuAAAAAAANZXhwaXJ5X2xlZGdlcgAAAAAAAAQAAAAAAAAABmlzX2J1eQAAAAAAAQAAACwwIGxpbWl0LCAxIGltbWVkaWF0ZS1vci1jYW5jZWwsIDIgcG9zdC1vbmx5LgAAAARraW5kAAAABAAAAAAAAAAJbWF4X2ZpbGxzAAAAAAAABAAAABxMb3RzIG9mIDEsMDAwIG91dGNvbWUgYXRvbXMuAAAABHNpemUAAAAGAAAAI0Nhc2ggYXRvbXMgcGVyIDEsMDAwIG91dGNvbWUgYXRvbXMuAAAAAAR0aWNrAAAABAAAAAAAAAADeWVzAAAAAAE=", "AAAAAAAAAAAAAAAKY2FuY2VsX2FsbAAAAAAAAwAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAADeWVzAAAAAAEAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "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", "AAAAAAAAAAAAAAAMbGlzdGluZ19oYXNoAAAAAQAAAAAAAAAHbGlzdGluZwAAAAfQAAAADUVuZ2luZUxpc3RpbmcAAAAAAAABAAAD7gAAACA=", "AAAABQAAAAAAAAAAAAAAC1Nwb3RTZXR0bGVkAAAAAAEAAAAMc3BvdF9zZXR0bGVkAAAAAgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAAAAAAAA1maW5hbF9vdXRjb21lAAAAAAAABAAAAAAAAAAC", "AAAAAAAAAAAAAAANY3JlYXRlX21hcmtldAAAAAAAAAIAAAAAAAAAB2xpc3RpbmcAAAAH0AAAAA1FbmdpbmVMaXN0aW5nAAAAAAAAAAAAAAxsaXN0aW5nX2hhc2gAAAPuAAAAIAAAAAA=", "AAAAAAAAAAAAAAANb3V0Y29tZV9zdGF0ZQAAAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAB9AAAAAMT3V0Y29tZVN0YXRl", "AAAAAAAAAAAAAAAOc2V0dGxlX2ludmFsaWQAAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAE=", "AAAAAAAAAAAAAAASbW9uaXRvcl9yZXN0cmljdGVkAAAAAAABAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAAB", "AAAABQAAAAAAAAAAAAAAElNwb3RNYXJrZXREZXBsb3llZAAAAAAAAQAAABRzcG90X21hcmtldF9kZXBsb3llZAAAAAMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAMbGlzdGluZ19oYXNoAAAD7gAAACAAAAAAAAAAAAAAAAtzY2hlZHVsZWRfdAAAAAAGAAAAAAAAAAI=", "AAAAAAAAAAAAAAAabWF0ZXJpYWxpemVfc2NoZWR1bGVkX2hhbHQAAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAfQAAAACEhhbHRJbmZvAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAEYnVybgAAAAIAAAAAAAAABGZyb20AAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAA", "AAAAAAAAAAAAAAAEbWludAAAAAIAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAEbmFtZQAAAAAAAAABAAAAEA==", "AAAAAAAAAAAAAAAGc3ltYm9sAAAAAAAAAAAAAQAAABA=", "AAAAAAAAAAAAAAAHYXBwcm92ZQAAAAAEAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAHc3BlbmRlcgAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAEWxpdmVfdW50aWxfbGVkZ2VyAAAAAAAABAAAAAA=", "AAAAAAAAAAAAAAAHYmFsYW5jZQAAAAABAAAAAAAAAAJpZAAAAAAAEwAAAAEAAAAL", "AAAABQAAAAAAAAAAAAAABkJ1cm5lZAAAAAAAAQAAAARidXJuAAAAAgAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAA==", "AAAABQAAAAAAAAAAAAAABk1pbnRlZAAAAAAAAQAAAARtaW50AAAAAgAAAAAAAAACdG8AAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAA==", "AAAAAAAAAAAAAAAIZGVjaW1hbHMAAAAAAAAAAQAAAAQ=", "AAAAAAAAAAAAAAAIdHJhbnNmZXIAAAADAAAAAAAAAARmcm9tAAAAEwAAAAAAAAACdG8AAAAAABQAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=", "AAAAAAAAAAAAAAAJYWxsb3dhbmNlAAAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAAAAAAAB3NwZW5kZXIAAAAAEwAAAAEAAAAL", "AAAAAAAAAAAAAAAJYnVybl9mcm9tAAAAAAAAAwAAAAAAAAAHc3BlbmRlcgAAAAATAAAAAAAAAARmcm9tAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAA==", "AAAABQAAAAAAAAAAAAAACEFwcHJvdmVkAAAAAQAAAAdhcHByb3ZlAAAAAAQAAAAAAAAABGZyb20AAAATAAAAAQAAAAAAAAAHc3BlbmRlcgAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAARbGl2ZV91bnRpbF9sZWRnZXIAAAAAAAAEAAAAAAAAAAE=", "AAAAAAAAAAAAAAAKdG9rZW5faW5mbwAAAAAAAAAAAAEAAAPpAAAH0AAAAAlUb2tlbkluZm8AAAAAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAMdG90YWxfc3VwcGx5AAAAAAAAAAEAAAPpAAAACwAAB9AAAAAFRXJyb3IAAAA=", "AAAABQAAAAAAAAAAAAAAC1RyYW5zZmVycmVkAAAAAAEAAAAIdHJhbnNmZXIAAAAEAAAAAAAAAARmcm9tAAAAEwAAAAEAAAAAAAAAAnRvAAAAAAATAAAAAQAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAALdG9fbXV4ZWRfaWQAAAAD6AAAAAYAAAAAAAAAAg==", "AAAAAAAAAAAAAAANdHJhbnNmZXJfZnJvbQAAAAAAAAQAAAAAAAAAB3NwZW5kZXIAAAAAEwAAAAAAAAAEZnJvbQAAABMAAAAAAAAAAnRvAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAA", "AAAAAAAAAAAAAAAFbWVyZ2UAAAAAAAAEAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAhyZWNlaXZlcgAAABMAAAAAAAAABWF0b21zAAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAFc3BsaXQAAAAAAAAEAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAhyZWNlaXZlcgAAABMAAAAAAAAABWF0b21zAAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAFdmF1bHQAAAAAAAABAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAPpAAAH0AAAAAxPdXRjb21lVmF1bHQAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAGcmVkZWVtAAAAAAAFAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAhyZWNlaXZlcgAAABMAAAAAAAAACXllc19hdG9tcwAAAAAAAAYAAAAAAAAACG5vX2F0b21zAAAABgAAAAEAAAPpAAAABgAAB9AAAAAFRXJyb3IAAAA=", "AAAABQAAAAAAAAAAAAAABUJvdW5kAAAAAAAAAQAAAAVib3VuZAAAAAAAAAMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAGdGFyZ2V0AAAAAAATAAAAAAAAAAAAAAAMbGlzdGluZ19oYXNoAAAD7gAAACAAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAABVNwbGl0AAAAAAAAAQAAAAVzcGxpdAAAAAAAAAQAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAAIcmVjZWl2ZXIAAAATAAAAAAAAAAAAAAAFYXRvbXMAAAAAAAAGAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAABk1lcmdlZAAAAAAAAQAAAAZtZXJnZWQAAAAAAAQAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAAIcmVjZWl2ZXIAAAATAAAAAAAAAAAAAAAFYXRvbXMAAAAAAAAGAAAAAAAAAAI=", "AAAABQAAAAAAAAAAAAAACFJlZGVlbWVkAAAAAQAAAAhyZWRlZW1lZAAAAAYAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAAIcmVjZWl2ZXIAAAATAAAAAAAAAAAAAAAJeWVzX2F0b21zAAAAAAAABgAAAAAAAAAAAAAACG5vX2F0b21zAAAABgAAAAAAAAAAAAAABHBhaWQAAAAGAAAAAAAAAAI=", "AAAAAAAAAAAAAAALYmluZF9tYXJrZXQAAAAAAQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAD6QAAABMAAAfQAAAABUVycm9yAAAA", "AAAAAQAAAAAAAAAAAAAADE91dGNvbWVWYXVsdAAAAA0AAAAAAAAADWZpbmFsX291dGNvbWUAAAAAAAAEAAAAAAAAAAxpc3N1YW5jZV9jYXAAAAAKAAAAAAAAAAxsaXN0aW5nX2hhc2gAAAPuAAAAIAAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAAAm5vAAAAAAATAAAAL05ldCBzcGxpdHMgbGVzcyBtZXJnZXMuIEZpeGVkIGFmdGVyIHJlc29sdXRpb24uAAAAABBvdXRzdGFuZGluZ19zZXRzAAAACgAAAAAAAAAOcGF5b3V0X3llc193YWQAAAAAAAwAAAAAAAAACHJlc29sdmVkAAAAAQAAAAAAAAAKcnVsZXNfaGFzaAAAAAAD7gAAACAAAAAAAAAAC3NjaGVkdWxlZF90AAAAAAYAAAAAAAAABnRhcmdldAAAAAAD6AAAABMAAAAAAAAAFHRvdGFsX3JlZGVlbWVkX2F0b21zAAAACgAAAAAAAAADeWVzAAAAABM=", "AAAAAAAAAAAAAAAPc3luY19yZXNvbHV0aW9uAAAAAAEAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAA+kAAAAMAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAARdmlld19yZWRlZW1fdmFsdWUAAAAAAAADAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAJeWVzX2F0b21zAAAAAAAADAAAAAAAAAAIbm9fYXRvbXMAAAAMAAAAAQAAA+kAAAAMAAAH0AAAAAVFcnJvcgAAAA==", "AAAABQAAAAAAAAAAAAAAEFJlc29sdXRpb25TeW5jZWQAAAABAAAAEXJlc29sdXRpb25fc3luY2VkAAAAAAAABQAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAAAAAAAAdvdXRjb21lAAAAAAQAAAAAAAAAAAAAAA5wYXlvdXRfeWVzX3dhZAAAAAAADAAAAAAAAAAAAAAAC3NuYXBzaG90X2lkAAAAA+4AAAAgAAAAAAAAAAAAAAAQb3V0c3RhbmRpbmdfc2V0cwAAAAoAAAAAAAAAAg==", "AAAAAAAAAAAAAAASdmlld19pc3N1YW5jZV9vcGVuAAAAAAABAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAPpAAAAAQAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAUY3JlYXRlX291dGNvbWVfdmF1bHQAAAAEAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAKcnVsZXNfaGFzaAAAAAAD7gAAACAAAAAAAAAAC3NjaGVkdWxlZF90AAAAAAYAAAAAAAAADGlzc3VhbmNlX2NhcAAAAAoAAAABAAAD6QAAB9AAAAAMT3V0Y29tZVZhdWx0AAAH0AAAAAVFcnJvcgAAAA==", "AAAABQAAAAAAAAAAAAAAE091dGNvbWVWYXVsdENyZWF0ZWQAAAAAAQAAABVvdXRjb21lX3ZhdWx0X2NyZWF0ZWQAAAAAAAAEAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAAAAAAAA3llcwAAAAATAAAAAAAAAAAAAAACbm8AAAAAABMAAAAAAAAAAAAAAAxpc3N1YW5jZV9jYXAAAAAKAAAAAAAAAAI=", "AAAAAAAAAIVBbnlvbmUgY2FuIHBheSB0aGUgb3duZXIuIFJldGlyZSBib3RoIGJvb2sgZXBvY2hzIGZpcnN0LCBzbyBvcmRlcnMKY2Fubm90IHJlc2VydmUgZnVuZHMgZm9yZXZlciBvciByZWxlYXNlIHRoZW0gdHdpY2UgYWZ0ZXIgZmluYWxpdHkuAAAAAAAABWNsYWltAAAAAAAAAgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAAAAAAABW93bmVyAAAAAAAAEwAAAAEAAAPpAAAACgAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAGdG90YWxzAAAAAAABAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAEAAAPpAAAH0AAAAApTcG90VG90YWxzAAAAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAHYWNjb3VudAAAAAACAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAA+kAAAfQAAAAC1Nwb3RBY2NvdW50AAAAB9AAAAAFRXJyb3IAAAA=", "AAAAAAAAAAAAAAAHZGVwb3NpdAAAAAADAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAVhdG9tcwAAAAAAAAoAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAAAAAAAAAAAId2l0aGRyYXcAAAADAAAAAAAAAAVvd25lcgAAAAAAABMAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAAAVhdG9tcwAAAAAAAAoAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA", "AAAAAQAAAAAAAAAAAAAACFBvc2l0aW9uAAAABAAAACFTaGFyZXMgcmVzZXJ2ZWQgZm9yIHJlc3RpbmcgYXNrcy4AAAAAAAAJYXNrX2F0b21zAAAAAAAACgAAAC9DYXNoIHJlc2VydmVkIGZvciByZXN0aW5nIGJpZHMgb24gdGhpcyBvdXRjb21lLgAAAAAJYmlkX2F0b21zAAAAAAAACgAAAAAAAAAFZXBvY2gAAAAAAAAGAAAAAAAAAApmcmVlX2F0b21zAAAAAAAK", "AAAAAAAAAAAAAAAKbWVyZ2Vfc2V0cwAAAAAAAwAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAFYXRvbXMAAAAAAAAKAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAAAAAAAAAAAKc3BsaXRfc2V0cwAAAAAAAwAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAAFYXRvbXMAAAAAAAAKAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==", "AAAAAQAAAAAAAAAAAAAAClNwb3RUb3RhbHMAAAAAAAUAAAAzQ29tcGxldGUgc2V0cyBsZXNzIG1lcmdlcyBhbmQgY2xhaW1zIGFjdHVhbGx5IHBhaWQuAAAAAA1iYWNraW5nX2F0b21zAAAAAAAACgAAAD9GcmVlIGNhc2ggYW5kIGNhc2ggb24gcmVzdGluZyBiaWRzLCBpbmNsdWRpbmcgbWF0Y2hlZCBwcm9jZWVkcy4AAAAACmNhc2hfYXRvbXMAAAAAAAoAAAAAAAAACG5vX2F0b21zAAAACgAAAAAAAAAHdHJhZGVycwAAAAAEAAAAAAAAAAl5ZXNfYXRvbXMAAAAAAAAK", "AAAAAQAAAAAAAAAAAAAAC1Nwb3RBY2NvdW50AAAAAAUAAAAAAAAACmNhc2hfYXRvbXMAAAAAAAoAAAAAAAAAB2NsYWltZWQAAAAAAQAAAAAAAAACbm8AAAAAB9AAAAAIUG9zaXRpb24AAAAAAAAABnRyYWRlcgAAAAAABAAAAAAAAAADeWVzAAAAB9AAAAAIUG9zaXRpb24=", "AAAABQAAAAAAAAAAAAAAC1Nwb3RDbGFpbWVkAAAAAAEAAAAMc3BvdF9jbGFpbWVkAAAABgAAAAAAAAAJbWFya2V0X2lkAAAAAAAD7gAAACAAAAABAAAAAAAAAAVvd25lcgAAAAAAABMAAAABAAAAAAAAAApjYXNoX2F0b21zAAAAAAAKAAAAAAAAAAAAAAAJeWVzX2F0b21zAAAAAAAACgAAAAAAAAAAAAAACG5vX2F0b21zAAAACgAAAAAAAAAAAAAACnBhaWRfYXRvbXMAAAAAAAoAAAAAAAAAAg==", "AAAABQAAAAAAAAAAAAAADFNwb3RNb3ZlbWVudAAAAAEAAAANc3BvdF9tb3ZlbWVudAAAAAAAAAQAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAAGYWN0aW9uAAAAAAARAAAAAAAAAAAAAAAFYXRvbXMAAAAAAAAKAAAAAAAAAAI=", "AAAAAAAAAAAAAAAPdHJhbnNmZXJfc2hhcmVzAAAAAAUAAAAAAAAABW93bmVyAAAAAAAAEwAAAAAAAAAIcmVjZWl2ZXIAAAATAAAAAAAAAAltYXJrZXRfaWQAAAAAAAPuAAAAIAAAAAAAAAADeWVzAAAAAAEAAAAAAAAABWF0b21zAAAAAAAACgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=", "AAAABQAAAAAAAAAAAAAAEVNoYXJlc1RyYW5zZmVycmVkAAAAAAAAAQAAABJzaGFyZXNfdHJhbnNmZXJyZWQAAAAAAAUAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAQAAAAAAAAAFb3duZXIAAAAAAAATAAAAAQAAAAAAAAAIcmVjZWl2ZXIAAAATAAAAAAAAAAAAAAADeWVzAAAAAAEAAAAAAAAAAAAAAAVhdG9tcwAAAAAAAAoAAAAAAAAAAg==", "AAAAAQAAABJXaGF0IGEgaGFsdCBmcm96ZS4AAAAAAAAAAAAISGFsdEluZm8AAAADAAAAJlRoZSBlY29ub21pYyBoYWx0IHRpbWUgKHVuaXggc2Vjb25kcykuAAAAAAAQZWNvbm9taWNfaGFsdF9hdAAAAAYAAAAAAAAABmhhbHRlZAAAAAAAAQAAACNPcGVuIGludGVyZXN0IGF0IHRoZSBoYWx0LCBpbiBsb3RzLgAAAAAMb2lfaGFsdF9sb3RzAAAABg==", "AAAAAQAAAJFGaW5hbE91dGNvbWUgY29kZXMgaGVyZSBhcmUgdGhlIGVuZ2luZSdzICgwIHVuc2V0LCAxIE5PLCAyIFlFUywgMyBJTlZBTElEKS4KQW4gSU5WQUxJRCBvdXRjb21lIG1heSBiZSBmaW5hbCBiZWZvcmUgdGhlIHRhcmdldCBjYXB0dXJlcyBpdHMgcHJpY2UuAAAAAAAAAAAAAAxPdXRjb21lU3RhdGUAAAAEAAAAAAAAAA1maW5hbF9vdXRjb21lAAAAAAAABAAAAAAAAAAGaGFsdGVkAAAAAAABAAAAAAAAABFpbnZhbGlkX3ByaWNlX3dhZAAAAAAAA+gAAAAMAAAAAAAAAAtzbmFwc2hvdF9pZAAAAAPuAAAAIA==", "AAAAAQAAAClgSU1hcmtldENvbmZpZy5MaXN0aW5nYCwgZmllbGQgZm9yIGZpZWxkLgAAAAAAAAAAAAANRW5naW5lTGlzdGluZwAAAAAAABsAAAAAAAAAEmJvb3RzdHJhcF9iYW5kX3dhZAAAAAAADAAAAAAAAAASY2FwdHVyZV9ncmFjZV9zZWNzAAAAAAAGAAAAAAAAABBkZXBsb3ltZW50X2NhcF94AAAADAAAAAAAAAAMZGVwdGhfbl9sb3RzAAAADAAAAAAAAAAPZmFsbGJhY2tfbGlzdGVkAAAAAAEAAAAAAAAAEmZhbGxiYWNrX3ByaWNlX3dhZAAAAAAADAAAAAAAAAAPZnVuZGluZ19lbmFibGVkAAAAAAEAAAAAAAAACmdvdmVybmFuY2UAAAAAABMAAAAAAAAAEGluZGV4X3J1bGVzX2hhc2gAAAPuAAAAIAAAADFlZDI1NTE5IHB1YmxpYyBrZXkgdGhhdCBzaWducyBpbmRleCBvYnNlcnZhdGlvbnMuAAAAAAAADGluZGV4X3NpZ25lcgAAA+4AAAAgAAAAAAAAAA9pbmRleF9zb3VyY2VfaWQAAAAD7gAAACAAAAAAAAAACWxpc3RlZF9hdAAAAAAAAAYAAAAAAAAACW1hcmtldF9pZAAAAAAAA+4AAAAgAAAAAAAAABdtYXhfbGlxX2xvdHNfcGVyX2xlZGdlcgAAAAAGAAAAAAAAAA5tYXhfb3JkZXJfbG90cwAAAAAABgAAAAAAAAAObWF4X3NwcmVhZF93YWQAAAAAAAwAAAAAAAAAC21heF90cmFkZXJzAAAAAAQAAAAAAAAADm1pbl9vcmRlcl9sb3RzAAAAAAAGAAAAAAAAAAdtb25pdG9yAAAAABMAAAA0VGhlIGNvbnRyYWN0IGFsbG93ZWQgdG8gY3JlYXRlIG1hcmtldHMgKHRoZSBvcmFjbGUpLgAAAAhyZWdpc3RyeQAAABMAAAA1VGhlIGNvbnRyYWN0IGFsbG93ZWQgdG8gaGFsdCBhbmQgc2V0dGxlICh0aGUgb3JhY2xlKS4AAAAAAAAUcmVzb2x1dGlvbl9hdXRob3JpdHkAAAATAAAAAAAAAApydWxlc19oYXNoAAAAAAPuAAAAIAAAAAAAAAALc2NoZWR1bGVkX3QAAAAABgAAAAAAAAALc291cmNlX2hhc2gAAAAD7gAAACAAAAAAAAAACHRlbXBsYXRlAAAABAAAAClUaGUgY29sbGF0ZXJhbCB0b2tlbiAoYSBTRVAtNDEgY29udHJhY3QpLgAAAAAAAAV0b2tlbgAAAAAAABMAAAAAAAAACXZvaWRfc2VjcwAAAAAAAAY="]),
      options
    );
  }

   static deploy<T = Client>(args: { init: Init }, options: MethodOptions & Omit<ContractClientOptions, 'contractId'> & { salt?: Uint8Array; address?: string; } & ({ wasmHash: Uint8Array | string; format?: "hex" | "base64"; externalRef?: never; } | { externalRef: ExternalExecutableRef; wasmHash?: never; format?: never; })): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy(args, options);
  }
  public readonly fromJson = {
    config : this.txFromJson<Result<Config, Error>>,  order : this.txFromJson<Result<OrderInfo | null, Error>>,  prune : this.txFromJson<Result<boolean, Error>>,  cancel : this.txFromJson<Result<null, Error>>,  cancel_all : this.txFromJson<Result<null, Error>>,  best_prices : this.txFromJson<Result<Top, Error>>,  place_order : this.txFromJson<Result<number, Error>>,  level_orders : this.txFromJson<Result<Array<OrderInfo>, Error>>,  halt : this.txFromJson<HaltInfo>,  spot : this.txFromJson<Result<Spot, Error>>,  settle : this.txFromJson<boolean>,  listing_hash : this.txFromJson<Uint8Array>,  create_market : this.txFromJson<void>,  outcome_state : this.txFromJson<OutcomeState>,  settle_invalid : this.txFromJson<boolean>,  monitor_restricted : this.txFromJson<boolean>,  materialize_scheduled_halt : this.txFromJson<Result<HaltInfo, Error>>,  burn : this.txFromJson<void>,  mint : this.txFromJson<Result<null, Error>>,  name : this.txFromJson<string>,  symbol : this.txFromJson<string>,  approve : this.txFromJson<void>,  balance : this.txFromJson<bigint>,  decimals : this.txFromJson<number>,  transfer : this.txFromJson<void>,  allowance : this.txFromJson<bigint>,  burn_from : this.txFromJson<void>,  token_info : this.txFromJson<Result<TokenInfo, Error>>,  total_supply : this.txFromJson<Result<bigint, Error>>,  transfer_from : this.txFromJson<void>,  merge : this.txFromJson<Result<null, Error>>,  split : this.txFromJson<Result<null, Error>>,  vault : this.txFromJson<Result<OutcomeVault, Error>>,  redeem : this.txFromJson<Result<bigint, Error>>,  bind_market : this.txFromJson<Result<string, Error>>,  sync_resolution : this.txFromJson<Result<bigint, Error>>,  view_redeem_value : this.txFromJson<Result<bigint, Error>>,  view_issuance_open : this.txFromJson<Result<boolean, Error>>,  create_outcome_vault : this.txFromJson<Result<OutcomeVault, Error>>,  claim : this.txFromJson<Result<bigint, Error>>,  totals : this.txFromJson<Result<SpotTotals, Error>>,  account : this.txFromJson<Result<SpotAccount, Error>>,  deposit : this.txFromJson<Result<null, Error>>,  withdraw : this.txFromJson<Result<null, Error>>,  merge_sets : this.txFromJson<Result<null, Error>>,  split_sets : this.txFromJson<Result<null, Error>>,  transfer_shares : this.txFromJson<Result<null, Error>>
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
   * Build a topics filter row for the "SpotFill" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotFillEventFilter(topicValues?: { market_id?: Uint8Array; yes?: boolean }): string[] {
    return this.spec.eventTopicFilter("SpotFill", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotPlaced" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotPlacedEventFilter(topicValues?: { market_id?: Uint8Array; yes?: boolean }): string[] {
    return this.spec.eventTopicFilter("SpotPlaced", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotCancelled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotCancelledEventFilter(topicValues?: { market_id?: Uint8Array; yes?: boolean }): string[] {
    return this.spec.eventTopicFilter("SpotCancelled", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotCancelledAll" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotCancelledAllEventFilter(topicValues?: { market_id?: Uint8Array; yes?: boolean }): string[] {
    return this.spec.eventTopicFilter("SpotCancelledAll", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotHalted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotHaltedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("SpotHalted", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotSettled" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotSettledEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("SpotSettled", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotMarketDeployed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotMarketDeployedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("SpotMarketDeployed", topicValues);
  }
  /**
   * Build a topics filter row for the "Burned" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  burnedEventFilter(topicValues?: { from?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Burned", topicValues);
  }
  /**
   * Build a topics filter row for the "Minted" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mintedEventFilter(topicValues?: { to?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Minted", topicValues);
  }
  /**
   * Build a topics filter row for the "Approved" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  approvedEventFilter(topicValues?: { from?: string | Address; spender?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Approved", topicValues);
  }
  /**
   * Build a topics filter row for the "Transferred" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  transferredEventFilter(topicValues?: { from?: string | Address; to?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Transferred", topicValues);
  }
  /**
   * Build a topics filter row for the "Bound" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  boundEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("Bound", topicValues);
  }
  /**
   * Build a topics filter row for the "Split" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  splitEventFilter(topicValues?: { market_id?: Uint8Array; owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Split", topicValues);
  }
  /**
   * Build a topics filter row for the "Merged" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  mergedEventFilter(topicValues?: { market_id?: Uint8Array; owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Merged", topicValues);
  }
  /**
   * Build a topics filter row for the "Redeemed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  redeemedEventFilter(topicValues?: { market_id?: Uint8Array; owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("Redeemed", topicValues);
  }
  /**
   * Build a topics filter row for the "ResolutionSynced" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  resolutionSyncedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("ResolutionSynced", topicValues);
  }
  /**
   * Build a topics filter row for the "OutcomeVaultCreated" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  outcomeVaultCreatedEventFilter(topicValues?: { market_id?: Uint8Array }): string[] {
    return this.spec.eventTopicFilter("OutcomeVaultCreated", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotClaimed" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotClaimedEventFilter(topicValues?: { market_id?: Uint8Array; owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SpotClaimed", topicValues);
  }
  /**
   * Build a topics filter row for the "SpotMovement" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  spotMovementEventFilter(topicValues?: { market_id?: Uint8Array; owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SpotMovement", topicValues);
  }
  /**
   * Build a topics filter row for the "SharesTransferred" event, for use in `Api.EventFilter.topics` when calling `server.getEvents`. Omitted fields match any value.
   */
  sharesTransferredEventFilter(topicValues?: { market_id?: Uint8Array; owner?: string | Address }): string[] {
    return this.spec.eventTopicFilter("SharesTransferred", topicValues);
  }
}