//! Local Protocol 30 workflow against prebuilt contract artifacts. No engine
//! crate dependency, mock market, network calls, or real signing keys.
#[path = "support/sets.rs"]
mod sets;
#[allow(dead_code)]
#[path = "../tests/support/mod.rs"]
mod support;
use ed25519_dalek::Signer;
use eros_interfaces::ResolvableMarketClient;
use eros_oracle::{FinalizeStatus, OracleClient, State};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    contractclient, contracttype,
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    vec,
    xdr::ToXdr,
    Address, BytesN, Env, Map, Symbol, TryFromVal, Val, Vec, U256,
};
use std::{cell::OnceCell, path::PathBuf};
use support::{id, Id, World, BOND, T, VOID};

#[contracttype]
#[derive(Clone)]
struct Observation {
    source_id: Id,
    sequence: u64,
    observed_at: u64,
    published_at: u64,
    price_wad: U256,
    impact_bid_wad: U256,
    impact_ask_wad: U256,
    bid_depth_lots: U256,
    ask_depth_lots: U256,
    source_rules_hash: Id,
}

#[contracttype]
#[derive(Clone)]
struct Order {
    kind: u32,
    is_buy: bool,
    reduce_only: bool,
    tick: u32,
    size: u64,
    max_fills: u32,
    expiry_ledger: u32,
}

type View = Map<Symbol, Val>;

// Narrow test-only surface for setup and independent readback from the various modules.
#[allow(dead_code)]
#[contractclient(name = "Module")]
trait Calls {
    fn set_modules(env: Env, modules: Vec<Address>);
    fn modules(env: Env) -> Vec<Address>;
    fn deposit(env: Env, owner: Address, atoms: i128);
    fn allocate(env: Env, owner: Address, market_id: Id, atoms: i128);
    fn activate_market(env: Env, market_id: Id);
    fn market_state(env: Env, market_id: Id) -> View;
    fn submit_observation(env: Env, market_id: Id, obs: Observation, sig: BytesN<64>);
    fn place_order(env: Env, owner: Address, market_id: Id, order: Order) -> u32;
    fn settlement(env: Env, market_id: Id) -> View;
    fn capture_invalid_price(env: Env, market_id: Id) -> (u32, bool);
    fn prepare_snapshot_chunk(env: Env, market_id: Id, limit: u64) -> View;
    fn prepare_payout_chunk(env: Env, market_id: Id, limit: u64) -> View;
    fn finish_preparation(env: Env, market_id: Id) -> bool;
    fn claimable(env: Env, market_id: Id, owner: Address) -> i128;
    fn claim(env: Env, market_id: Id, owner: Address) -> i128;
}

fn field<T: TryFromVal<Env, Val>>(e: &Env, v: &View, key: &str) -> T
where
    T::Error: std::fmt::Debug,
{
    T::try_from_val(e, &v.get(Symbol::new(e, key)).unwrap()).unwrap()
}

fn meter(e: &Env, name: &str) {
    let r = e.cost_estimate().resources();
    println!(
        "{name} CPU {} memory {} writes {} / {} bytes events {} bytes",
        r.instructions, r.mem_bytes, r.write_entries, r.write_bytes, r.contract_events_size_bytes
    );
    assert!(r.instructions <= 400_000_000 && r.mem_bytes <= 41_943_040);
    assert!(
        r.write_bytes <= 132_096
            && r.write_entries <= 200
            && r.contract_events_size_bytes <= 16_384
    );
}

// Sign the production index encoding independently. The vault ScVal has two
// 4-byte XDR discriminants followed by the 32-byte contract id.
fn observe(w: &World, account: &Module, vault: &Address, mid: &Id, seq: u64) {
    let e = &w.e;
    let domain = Sha256::new()
        .chain_update(b"eros:observation")
        .chain_update(vault.to_xdr(e).slice(8..).to_alloc_vec())
        .chain_update(e.ledger().network_id().to_array())
        .chain_update(1u32.to_le_bytes())
        .finalize();
    let t = e.ledger().timestamp();
    let u = |v| U256::from_u128(e, v);
    let obs = Observation {
        source_id: id(e, 1),
        sequence: seq,
        observed_at: t,
        published_at: t,
        price_wad: u(500_000_000_000_000_000),
        impact_bid_wad: u(490_000_000_000_000_000),
        impact_ask_wad: u(510_000_000_000_000_000),
        bid_depth_lots: u(500),
        ask_depth_lots: u(500),
        source_rules_hash: id(e, 2),
    };
    let mut msg = Sha256::new()
        .chain_update(domain)
        .chain_update(mid.to_array())
        .chain_update(obs.source_id.to_array())
        .chain_update(seq.to_le_bytes())
        .chain_update(t.to_le_bytes())
        .chain_update(t.to_le_bytes());
    for v in [
        &obs.price_wad,
        &obs.impact_bid_wad,
        &obs.impact_ask_wad,
        &obs.bid_depth_lots,
        &obs.ask_depth_lots,
    ] {
        let mut le = v.to_be_bytes().to_alloc_vec();
        le.reverse();
        msg.update(le);
    }
    let digest = msg
        .chain_update(obs.source_rules_hash.to_array())
        .finalize();
    let sig = w.attestor.sign(&digest).to_bytes();
    account.submit_observation(mid, &obs, &BytesN::from_array(e, &sig));
}

fn main() {
    println!("DUMMY leveraged markets in a local Soroban test host");
    std::env::var_os("EROS_TEST_WASM").expect("EROS_TEST_WASM directory required");
    let dir = PathBuf::from(
        std::env::args_os()
            .nth(1)
            .expect("path to engine wasm directory"),
    );
    let wasm = |name: &str| std::fs::read(dir.join(format!("eros_{name}.wasm"))).unwrap();
    // A second journey covers fully funded but flat accounts.
    let flat = std::env::args().skip(2).any(|s| s == "--flat");
    let with_sets = std::env::args().skip(2).any(|s| s == "--sets");
    let ids = OnceCell::new();
    let w = World::with_market(|e, oracle, token| {
        let governance = OracleClient::new(e, oracle).config().governance;
        let vault = e.register(
            wasm("vault").as_slice(),
            (
                &governance,
                token,
                Address::generate(e),
                oracle,
                oracle,
                Address::generate(e),
                0u32,
            ),
        );
        let register = |name| e.register(wasm(name).as_slice(), (&vault,));
        let engine = register("engine");
        let account = register("account");
        let trade = (!flat).then(|| register("trade"));
        let lens = register("lens");
        let mut modules = vec![e, engine.clone(), account.clone()];
        if let Some(t) = &trade {
            modules.push_back(t.clone());
        }
        Module::new(e, &vault).set_modules(&modules);
        ids.set((vault, account, trade, lens)).unwrap();
        engine
    });
    let e = &w.e;
    let o = w.o();
    let (vault_id, account_id, trade_id, lens_id) = ids.get().unwrap();
    let vault = Module::new(e, vault_id);
    let account = Module::new(e, account_id);
    let lens = Module::new(e, lens_id);
    let engine = Module::new(e, &w.market);
    let yes = sets::list_dummy(&w, 1, true);
    meter(e, "create_market");
    let no = sets::list_dummy(&w, 2, true);
    let invalid = sets::list_dummy(&w, 3, false);
    let markets = [&yes, &no, &invalid];
    let root = with_sets.then(|| {
        let root = sets::register(e, &w.oracle, &w.token);
        sets::issue(&w, &root, markets);
        root
    });
    let initial = (w.balance(&w.alice), w.balance(&w.bob));
    for who in [&w.alice, &w.bob] {
        vault.deposit(who, &30_000_000);
        if who == &w.alice {
            // A valid account invocation still needs vault approval for the module.
            let pinned = vault.modules();
            vault.set_modules(&vec![e, w.market.clone()]);
            assert!(account.try_allocate(who, &yes, &10_000_000).is_err());
            vault.set_modules(&pinned);
        }
        for mid in markets {
            account.allocate(who, mid, &10_000_000);
        }
    }
    for mid in markets {
        engine.activate_market(mid);
        assert!(field::<bool>(e, &lens.market_state(mid), "active"));
    }
    for (seq, t) in (1u32..).zip((1000..=1300).step_by(30)) {
        w.now(t);
        e.ledger().set_sequence_number(seq);
        for mid in markets {
            observe(&w, &account, vault_id, mid, seq.into());
        }
    }
    if let Some(trade_id) = trade_id {
        let trade = Module::new(e, trade_id);
        for mid in markets {
            let mut order = Order {
                kind: 2,
                is_buy: false,
                reduce_only: false,
                tick: 500,
                size: 12_346,
                max_fills: 8,
                expiry_ledger: 0,
            };
            assert_ne!(trade.place_order(&w.bob, mid, &order), 0);
            order.is_buy = true;
            order.kind = 1;
            assert_eq!(trade.place_order(&w.alice, mid, &order), 0);
            meter(e, "match");
        }
    }
    // Keepers use only contract-to-contract authorization.
    e.set_auths(&[]);
    let client = ResolvableMarketClient::new(e, &w.market);
    assert!(client.try_halt(&yes).is_err());
    assert!(client.try_settle_invalid(&yes).is_err());
    w.now(T + 900);
    for (mid, outcome) in [(&yes, 1), (&no, 2)] {
        assert!(o.request_resolution(mid));
        meter(e, "halt and request");
        let r = o.resolution(mid);
        assert_eq!(
            (r.halted_at, r.oi_halt_lots),
            (T, if flat { 0 } else { 12_346 })
        );
        w.submit(&w.report(mid, outcome));
        assert!(o.assert_proposal(mid));
        assert_eq!(o.resolution(mid).bond, if flat { 1_000_000 } else { BOND });
        assert_eq!(o.finalize_market(mid), FinalizeStatus::NotReady);
    }
    assert!(o.halt_scheduled(&invalid));
    w.now(T + 1080);
    for mid in [&yes, &no] {
        assert_eq!(o.finalize_market(mid), FinalizeStatus::Final);
        meter(e, "settle binary");
    }
    w.now(T + u64::from(VOID));
    assert!(o.void_market(&invalid));
    meter(e, "settle invalid");
    engine.capture_invalid_price(&invalid);
    // At tick 500, a 12,346-lot position gains or loses 6,173,000 atoms.
    // The missing-data fallback pays at 0.5, the entry price.
    for (mid, outcome, long, short) in [
        (&yes, 2, 16_173_000, 3_827_000),
        (&no, 1, 3_827_000, 16_173_000),
        (&invalid, 3, 10_000_000, 10_000_000),
    ] {
        let (long, short) = if flat {
            (10_000_000, 10_000_000)
        } else {
            (long, short)
        };
        let s = lens.settlement(mid);
        assert!(field::<bool>(e, &s, "oracle_finality_accepted"));
        assert_eq!(field::<u32>(e, &s, "final_outcome"), outcome);
        assert_eq!(o.resolution(mid).state, State::Final);
        assert_eq!(lens.claimable(mid, &w.alice), 0);
        assert!(field::<bool>(
            e,
            &engine.prepare_snapshot_chunk(mid, &2),
            "done"
        ));
        // The payout job scans all accounts, then allocates each payout.
        let scan = engine.prepare_payout_chunk(mid, &2);
        assert_eq!(field::<u64>(e, &scan, "cursor"), 2);
        assert_eq!(field::<u64>(e, &scan, "count"), 4);
        assert!(!field::<bool>(e, &scan, "done"));
        assert_eq!(lens.claimable(mid, &w.alice), 0);
        assert!(field::<bool>(
            e,
            &engine.prepare_payout_chunk(mid, &2),
            "done"
        ));
        assert!(engine.finish_preparation(mid));
        for (who, expected) in [(&w.alice, long), (&w.bob, short)] {
            assert_eq!(lens.claimable(mid, who), expected);
            if mid == &yes && who == &w.alice {
                // A failed SAC payout must roll back commit's preceding writes.
                let asset = StellarAssetClient::new(e, &w.token);
                let authorize = |flag: bool| {
                    e.mock_all_auths();
                    asset.set_authorized(who, &flag);
                    e.set_auths(&[]);
                };
                let before = w.balance(vault_id);
                authorize(false);
                assert!(account.try_claim(mid, who).is_err());
                assert_eq!(w.balance(vault_id), before);
                assert_eq!(lens.claimable(mid, who), expected);
                authorize(true);
            }
            let before = w.balance(who);
            assert_eq!(account.claim(mid, who), expected);
            assert_eq!(w.balance(who).checked_sub(before), expected.checked_mul(10));
            assert!(account.try_claim(mid, who).is_err());
        }
    }
    assert_eq!(o.treasury().total_committed, 0);
    assert_eq!(o.treasury().assertion, 100_000_000);
    assert_eq!((w.balance(&w.alice), w.balance(&w.bob)), initial);
    assert_eq!(w.balance(vault_id), 0);
    if let Some(root) = root {
        sets::redeem(&w, &root, markets);
    }
    println!(
        "Confirmed signed index, oracle YES/NO/INVALID and six exact cash payouts, flat={flat}"
    );
}
