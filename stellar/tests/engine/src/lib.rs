//! One deployed engine on the Soroban test host. By default the contracts run as native Rust; with
//! `EROS_TEST_WASM=<dir>` the same journeys run on the Wasm files `scripts/build.sh` wrote there,
//! and every call is metered and held to the network's transaction limits.

use ed25519_dalek::{Signer, SigningKey};
use eros_interfaces::EngineListing;
use eros_risk::state::{EnvelopeS, ParamsS};
use eros_shell::convert::key_of;
use eros_shell::generated::EngineError;
use eros_shell::state::Remote;
use eros_shell::types::{ObservationArgs, PlaceArgs};
use serde_json::Value;
use soroban_sdk::testutils::{Address as _, Events, Ledger};
use soroban_sdk::xdr::{ContractEventBody, ScVal};
use soroban_sdk::{
    token, vec, Address, Bytes, BytesN, Env, IntoVal, InvokeError, Symbol, TryFromVal, Val, Vec,
    U256,
};
use std::cell::RefCell;
use std::collections::BTreeMap;

pub const Q: u128 = 1_000_000_000_000_000_000;
/// One USDC in engine atoms.
pub const USDC: i128 = 1_000_000;
/// Token units per atom: a Stellar asset has seven decimals.
pub const SCALE: i128 = 10;
pub const T0: u64 = 1_000_000;

pub struct World {
    pub env: Env,
    pub token: Address,
    pub governance: Address,
    pub treasury: Address,
    /// Registry and resolution authority (the oracle in production).
    pub oracle: Address,
    pub allocator: Address,
    pub monitor: Address,
    pub signer: SigningKey,
    pub vault: Address,
    pub engine: Address,
    pub trade: Address,
    pub account: Address,
    pub keeper: Address,
    pub lens: Address,
    pub wasm: bool,
    /// Largest cost seen per call name: instructions, memory, written bytes, entries, event bytes.
    pub costs: RefCell<BTreeMap<String, [i64; 5]>>,
    schema: Value,
}

/// Testnet and mainnet limits per transaction, read from testnet on 2026-12-24.
const LIMITS: [i64; 5] = [400_000_000, 41_943_040, 132_096, 200, 16_384];

pub type Call<T> = Result<T, String>;

impl World {
    /// `profile`: 0 Production, 1 FastTestnet pricing.
    pub fn new(profile: u32) -> Self {
        let mut env = Env::new_with_config(soroban_sdk::testutils::EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.set_config(soroban_sdk::testutils::EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.ledger().with_mut(|l| {
            l.timestamp = T0;
            l.sequence_number = 1;
            l.min_persistent_entry_ttl = 120_960;
            l.max_entry_ttl = 3_110_400;
        });
        env.cost_estimate().budget().reset_unlimited();
        env.cost_estimate().disable_resource_limits();
        env.mock_all_auths();
        let a = || Address::generate(&env);
        let (governance, treasury, oracle, allocator, monitor) = (a(), a(), a(), a(), a());
        let token = env.register_stellar_asset_contract_v2(a()).address();
        let dir = std::env::var("EROS_TEST_WASM").ok();
        let bytes = |n: &str| {
            let d = dir.as_ref()?;
            let p = std::path::Path::new(d).join(format!("{n}.wasm"));
            Some(std::fs::read(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display())))
        };
        let args = (
            governance.clone(),
            token.clone(),
            treasury.clone(),
            oracle.clone(),
            oracle.clone(),
            allocator.clone(),
            profile,
        );
        let vault = match bytes("eros_vault") {
            Some(w) => env.register(w.as_slice(), args),
            None => env.register(eros_vault::ErosVault, args),
        };
        macro_rules! module {
            ($name:literal, $c:expr) => {
                match bytes($name) {
                    Some(w) => env.register(w.as_slice(), (vault.clone(),)),
                    None => env.register($c, (vault.clone(),)),
                }
            };
        }
        let engine = module!("eros_engine", eros_engine::ErosEngine);
        let trade = module!("eros_trade", eros_trade::ErosTrade);
        let account = module!("eros_account", eros_account::ErosAccount);
        let keeper = module!("eros_keeper", eros_keeper::ErosKeeper);
        let lens = module!("eros_lens", eros_lens::ErosLens);
        let schema = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../clients/src/engine-events.json");
        let w = Self {
            token,
            governance,
            treasury,
            oracle,
            allocator,
            monitor,
            signer: SigningKey::from_bytes(&[7; 32]),
            vault,
            engine,
            trade,
            account,
            keeper,
            lens,
            wasm: dir.is_some(),
            costs: RefCell::default(),
            schema: serde_json::from_str(&std::fs::read_to_string(schema).unwrap()).unwrap(),
            env,
        };
        let modules = vec![
            &w.env,
            w.engine.clone(),
            w.trade.clone(),
            w.account.clone(),
            w.keeper.clone(),
        ];
        w.ok::<()>(&w.vault, "set_modules", (modules,));
        w
    }

    /// Invoke a contract; the error is the contract error's name, or `trap`.
    pub fn call<T>(&self, c: &Address, f: &str, args: impl IntoVal<Env, Vec<Val>>) -> Call<T>
    where
        T: TryFromVal<Env, Val>,
        T::Error: std::fmt::Debug,
    {
        let r = self.env.try_invoke_contract::<T, EngineError>(
            c,
            &Symbol::new(&self.env, f),
            args.into_val(&self.env),
        );
        match r {
            Ok(v) => {
                if self.wasm {
                    self.meter(f);
                }
                Ok(v.expect("return type"))
            }
            Err(Ok(e)) => Err(format!("{e:?}")),
            Err(Err(InvokeError::Contract(n))) => Err(format!("contract error {n}")),
            Err(Err(InvokeError::Abort)) => Err("trap".into()),
        }
    }

    pub fn ok<T>(&self, c: &Address, f: &str, args: impl IntoVal<Env, Vec<Val>>) -> T
    where
        T: TryFromVal<Env, Val>,
        T::Error: std::fmt::Debug,
    {
        self.call(c, f, args).unwrap_or_else(|e| panic!("{f}: {e}"))
    }

    fn meter(&self, f: &str) {
        let r = self.env.cost_estimate().resources();
        let now = [
            r.instructions,
            r.mem_bytes,
            i64::from(r.write_bytes),
            i64::from(r.write_entries),
            i64::from(r.contract_events_size_bytes),
        ];
        for (n, (x, max)) in now.iter().zip(LIMITS).enumerate() {
            assert!(*x <= max, "{f}: resource {n} is {x}, over the limit {max}");
        }
        let mut c = self.costs.borrow_mut();
        let e = c.entry(f.into()).or_default();
        for (a, b) in e.iter_mut().zip(now) {
            *a = (*a).max(b);
        }
    }

    /// Print the largest cost of each call (Wasm runs only).
    pub fn print_costs(&self) {
        for (f, c) in self.costs.borrow().iter() {
            println!(
                "COST {f:28} {:>11} insn {:>9} mem {:>7} written {:>4} entries {:>6} event bytes",
                c[0], c[1], c[2], c[3], c[4]
            );
        }
    }

    // ----------------------------------------------------------------- time, money

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn at(&self, t: u64, ledger: u32) {
        self.env.ledger().with_mut(|l| {
            l.timestamp = t;
            l.sequence_number = ledger;
        });
    }

    /// Move time forward, one ledger per five seconds and at least one.
    pub fn advance(&self, secs: u64) {
        let seq = self.env.ledger().sequence();
        let n = u32::try_from(secs / 5).unwrap().max(1);
        self.at(self.now() + secs, seq + n);
    }

    pub fn mint(&self, to: &Address, atoms: i128) {
        token::StellarAssetClient::new(&self.env, &self.token).mint(to, &(atoms * SCALE));
    }

    /// Token balance in atoms.
    pub fn tokens(&self, of: &Address) -> i128 {
        let b = token::TokenClient::new(&self.env, &self.token).balance(of);
        assert_eq!(b % SCALE, 0, "whole atoms only");
        b / SCALE
    }

    /// A new wallet holding `usdc` USDC.
    pub fn wallet(&self, usdc: i128) -> Address {
        let a = Address::generate(&self.env);
        self.mint(&a, usdc * USDC);
        a
    }

    // ----------------------------------------------------------------- markets

    pub fn id(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }

    pub fn u(&self, v: u128) -> U256 {
        U256::from_u128(&self.env, v)
    }

    pub fn listing(&self, market: &BytesN<32>) -> EngineListing {
        let now = self.now();
        EngineListing {
            market_id: market.clone(),
            token: self.token.clone(),
            registry: self.oracle.clone(),
            resolution_authority: self.oracle.clone(),
            monitor: self.monitor.clone(),
            governance: self.governance.clone(),
            source_hash: self.id(4),
            rules_hash: self.id(5),
            index_source_id: self.id(2),
            index_signer: BytesN::from_array(&self.env, self.signer.verifying_key().as_bytes()),
            index_rules_hash: self.id(3),
            scheduled_t: now + 10 * 86_400,
            listed_at: now,
            capture_grace_secs: 3600,
            void_secs: 30 * 86_400,
            min_order_lots: 1,
            max_order_lots: u64::from(u32::MAX),
            max_liq_lots_per_ledger: 10_000_000,
            fallback_price_wad: self.u(Q / 2),
            deployment_cap_x: self.u(5),
            depth_n_lots: self.u(500),
            max_spread_wad: self.u(Q / 20),
            bootstrap_band_wad: self.u(Q / 20),
            max_traders: 1024,
            fallback_listed: true,
            template: 0,
            funding_enabled: false,
        }
    }

    pub fn create(&self, l: &EngineListing) -> Call<()> {
        let h: BytesN<32> = self.ok(&self.engine, "listing_hash", (l.clone(),));
        self.call(&self.engine, "create_market", (l.clone(), h))
    }

    pub fn new_market(&self, n: u8, edit: impl FnOnce(&mut EngineListing)) -> BytesN<32> {
        let id = self.id(n);
        let mut l = self.listing(&id);
        edit(&mut l);
        self.create(&l).expect("create_market");
        id
    }

    pub fn fund(&self, who: &Address, market: &BytesN<32>, usdc: i128) {
        self.ok::<()>(&self.vault, "deposit", (who, usdc * USDC));
        self.ok::<()>(&self.account, "allocate", (who, market, usdc * USDC));
    }

    pub fn fund_reserve(&self, who: &Address, market: &BytesN<32>, usdc: i128) {
        self.ok::<()>(&self.vault, "deposit", (who, usdc * USDC));
        self.ok::<()>(
            &self.account,
            "allocate_reserve",
            (who, market, usdc * USDC),
        );
    }

    pub fn place(&self, who: &Address, market: &BytesN<32>, p: PlaceArgs) -> Call<u32> {
        self.call(&self.trade, "place_order", (who, market, p))
    }

    // ----------------------------------------------------------------- prices

    pub fn observation(&self, seq: u64, price_wad: u128, bid_depth: u128) -> ObservationArgs {
        let cent = Q / 100;
        ObservationArgs {
            source_id: self.id(2),
            sequence: seq,
            observed_at: self.now(),
            published_at: self.now(),
            price_wad: self.u(price_wad),
            impact_bid_wad: self.u(price_wad - cent),
            impact_ask_wad: self.u(price_wad + cent),
            bid_depth_lots: self.u(bid_depth),
            ask_depth_lots: self.u(500),
            source_rules_hash: self.id(3),
        }
    }

    /// The signing message, built here from the documented encoding, not by the contract's code:
    /// sha256(sha256("eros:observation" || vault || network || 1u32) || packed fields).
    pub fn observation_message(&self, market: &BytesN<32>, o: &ObservationArgs) -> [u8; 32] {
        let e = &self.env;
        let sha = |b: &[u8]| e.crypto().sha256(&Bytes::from_slice(e, b)).to_array();
        let mut d = b"eros:observation".to_vec();
        d.extend(key_of(&self.vault).unwrap());
        d.extend(e.ledger().network_id().to_array());
        d.extend(1u32.to_le_bytes());
        let mut m = sha(&d).to_vec();
        m.extend(market.to_array());
        m.extend(o.source_id.to_array());
        for v in [o.sequence, o.observed_at, o.published_at] {
            m.extend(v.to_le_bytes());
        }
        for v in [
            &o.price_wad,
            &o.impact_bid_wad,
            &o.impact_ask_wad,
            &o.bid_depth_lots,
            &o.ask_depth_lots,
        ] {
            let mut be = [0u8; 32];
            v.to_be_bytes().copy_into_slice(&mut be);
            m.extend(be.iter().rev());
        }
        m.extend(o.source_rules_hash.to_array());
        sha(&m)
    }

    pub fn observe(&self, market: &BytesN<32>, o: &ObservationArgs, by: &SigningKey) -> Call<()> {
        let sig = by.sign(&self.observation_message(market, o)).to_bytes();
        let sig = BytesN::<64>::from_array(&self.env, &sig);
        self.call(
            &self.account,
            "submit_observation",
            (market, o.clone(), sig),
        )
    }

    // ----------------------------------------------------------------- state and events

    pub fn remote(&self) -> Remote {
        Remote::new(&self.env, self.vault.clone())
    }

    /// The market's stored state, read straight from the vault's entries.
    pub fn state(&self, market: &BytesN<32>) -> eros_shell::state::MarketState {
        eros_shell::state::MarketState::load(&self.remote(), market).expect("market")
    }

    pub fn free(&self, who: &Address) -> i128 {
        self.funds(who).free_atoms.get().try_into().unwrap()
    }

    pub fn funds(&self, who: &Address) -> eros_risk::collateral::UserFundsS {
        let r = self.remote();
        let k = r.b32(&key_of(who).unwrap());
        r.get_pod(eros_shell::vault::Key::Funds(k))
            .unwrap_or_default()
    }

    pub fn totals(&self) -> eros_risk::collateral::VaultS {
        let r = self.remote();
        r.get_pod(eros_shell::vault::Key::Vault).unwrap_or_default()
    }

    /// The engine events of the last call, decoded with the published JSON schema.
    pub fn events(&self) -> std::vec::Vec<Value> {
        let mut out = std::vec::Vec::new();
        let all = self.env.events().all().filter_by_contract(&self.vault);
        for e in all.events() {
            let ContractEventBody::V0(b) = &e.body;
            if !matches!(&b.topics[0], ScVal::Symbol(s) if s.to_string() == "engine") {
                continue;
            }
            let ScVal::Map(Some(m)) = &b.data else {
                panic!("event data is a map")
            };
            let ScVal::Bytes(x) = &m[0].val else {
                panic!("events are bytes")
            };
            out.extend(self.decode(x.as_slice()));
        }
        out
    }

    pub fn decode(&self, mut b: &[u8]) -> std::vec::Vec<Value> {
        let mut out = std::vec::Vec::new();
        fn take<'a>(b: &mut &'a [u8], n: usize) -> &'a [u8] {
            let (x, r) = b.split_at(n);
            *b = r;
            x
        }
        while !b.is_empty() {
            let tag = usize::from(take(&mut b, 1)[0]);
            let v = &self.schema[tag];
            let mut o = serde_json::json!({ "event": v["name"] });
            for f in v["fields"].as_array().unwrap() {
                let x = match f[1].as_str().unwrap() {
                    "u8" | "bool" | "CancelReason" | "RejectCode" => take(&mut b, 1)[0].into(),
                    "u16" => u16::from_le_bytes(take(&mut b, 2).try_into().unwrap()).into(),
                    "u32" => u32::from_le_bytes(take(&mut b, 4).try_into().unwrap()).into(),
                    "u64" => u64::from_le_bytes(take(&mut b, 8).try_into().unwrap()).into(),
                    "u128" => u128::from_le_bytes(take(&mut b, 16).try_into().unwrap())
                        .to_string()
                        .into(),
                    "i128" => i128::from_le_bytes(take(&mut b, 16).try_into().unwrap())
                        .to_string()
                        .into(),
                    t @ ("U256" | "I256") => {
                        let n = usize::from(take(&mut b, 1)[0]);
                        let x = take(&mut b, n);
                        let neg = t == "I256" && x.last().is_some_and(|x| *x >= 0x80);
                        let mut le = [if neg { 0xff } else { 0 }; 32];
                        le[..n].copy_from_slice(x);
                        if t == "U256" {
                            eros_math::U256::from_le_bytes(le).to_string().into()
                        } else {
                            eros_math::I256::from_le_bytes(le).to_string().into()
                        }
                    }
                    "Addr" | "[u8; 32]" => {
                        let h: String = take(&mut b, 32)
                            .iter()
                            .map(|x| format!("{x:02x}"))
                            .collect();
                        Value::from(h)
                    }
                    t => panic!("schema type {t}"),
                };
                o[f[0].as_str().unwrap()] = x;
            }
            out.push(o);
        }
        out
    }

    /// Tokens held equal the atoms the ledgers account for: every owner's free atoms and escrow
    /// plus every market's atoms, and the atoms across wallets and the vault never change.
    pub fn check_custody(&self, owners: &[&Address], markets: &[&BytesN<32>], total: i128) {
        let n = |v: eros_math::U256| i128::try_from(v).unwrap();
        let held = self.tokens(&self.vault);
        let v = self.totals();
        assert_eq!(
            held,
            n(v.recognized_atoms.get()),
            "tokens = recognized atoms"
        );
        let free: i128 = owners.iter().map(|o| self.free(o)).sum();
        let inside: i128 = markets
            .iter()
            .map(|m| n(self.state(m).m.custody.market_atoms.get()))
            .sum();
        assert_eq!(held, free + inside, "recognized = free + market atoms");
        let wallets: i128 = owners.iter().map(|o| self.tokens(o)).sum();
        assert_eq!(held + wallets, total, "atoms conserved");
    }
}

pub fn order(kind: u32, is_buy: bool, tick: u32, size: u64) -> PlaceArgs {
    PlaceArgs {
        kind,
        is_buy,
        reduce_only: false,
        tick,
        size,
        max_fills: 8,
        expiry_ledger: 0,
    }
}

/// The calibrated 5x profile the leverage and liquidation journeys stage: the `eros-risk`
/// `profile(5, true)` fixture. A test fixture, not a calibration.
pub fn calibrated_5x() -> ParamsS {
    let w = |v: u128| eros_risk::pod::U256s::of(eros_math::U256::from(v));
    let env = || {
        let mut e = EnvelopeS {
            valid_from: 0,
            valid_until: u64::MAX,
            h_len: 1,
            sigma_len: 1,
            ..EnvelopeS::default()
        };
        e.h_secs[0] = 1_000_000_000_000;
        e.sigma_wad[0] = w(0);
        e
    };
    ParamsS {
        h0_secs: w(300),
        absorption_claims_per_min: w(1000),
        queue_secs: w(0),
        hazard0_wad_per_day: w(Q / 10_000),
        hazard1_wad_per_day: w(Q / 10_000),
        epsilon_wad: w(Q / 100),
        gamma_wad: w(3 * Q / 2),
        s_wad: w(Q / 200),
        lambda_wad_per_claim: w(Q / 1_000_000),
        deployment_cap_x: w(5),
        realized: env(),
        template_env: env(),
        template: 0,
        calibrated: 1,
        _pad: [0; 6],
    }
}
