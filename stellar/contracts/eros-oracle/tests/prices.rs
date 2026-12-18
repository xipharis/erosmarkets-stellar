//! ST-11. Provider calls use the testnet wire types, without a signing key.
#[allow(dead_code)]
mod support;
use eros_oracle::*;
use soroban_sdk::{
    contract, contractimpl, contracttype, testutils::Ledger as _, vec, Address, BytesN, Env,
    Executable, IntoVal, String, Symbol, Val, I256, U256,
};
use support::*;

#[contracttype]
#[derive(Clone)]
struct Point {
    price: i128,
    timestamp: u64,
}
#[contracttype]
#[derive(Clone)]
struct Data {
    price: U256,
    package_timestamp: u64,
    write_timestamp: u64,
}
#[contracttype]
#[derive(Clone)]
struct Round {
    answer: I256,
    round_id: u64,
    timestamp: u64,
}

#[contract]
struct Provider;
#[contractimpl]
impl Provider {
    pub fn set(e: Env, dp: Val, data: Val) {
        e.storage().instance().set(&1u32, &dp);
        e.storage().instance().set(&2u32, &data);
    }
    pub fn decimals(e: Env) -> Val {
        e.storage().instance().get(&1u32).unwrap()
    }
    pub fn price(e: Env, asset: Val, timestamp: u64) -> Val {
        let a = (Symbol::new(&e, "Other"), Symbol::new(&e, "MOCK"));
        assert_eq!(
            soroban_sdk::Vec::<Val>::try_from_val(&e, &asset)
                .unwrap()
                .len(),
            2
        );
        assert_eq!(timestamp, T);
        assert_eq!(
            soroban_sdk::Vec::<Symbol>::try_from_val(&e, &asset)
                .unwrap()
                .get(1),
            Some(a.1)
        );
        Self::read_price_data(e)
    }
    pub fn base(e: Env) -> (Symbol, Symbol) {
        (Symbol::new(&e, "Other"), Symbol::new(&e, "USD"))
    }
    pub fn resolution() -> u32 {
        100
    }
    pub fn read_price_data(e: Env) -> Val {
        if e.storage().instance().has(&4u32) {
            panic!("provider trap")
        }
        if e.storage().instance().has(&3u32) {
            soroban_sdk::panic_with_error!(&e, Error::BadFeed)
        }
        e.storage().instance().get(&2u32).unwrap()
    }
    pub fn down(e: Env) {
        e.storage().instance().set(&3u32, &true);
    }
    pub fn trap(e: Env) {
        e.storage().instance().set(&4u32, &true);
    }
    pub fn upgrade(e: Env, hash: BytesN<32>) {
        e.deployer()
            .update_current_contract(soroban_sdk::ContractExecutable::Wasm(hash));
    }
    pub fn feed_id(e: Env) -> String {
        String::from_str(&e, "MOCK")
    }
}

mod incompatible {
    use super::*;
    #[contract]
    pub struct Upgrade;
    #[contractimpl]
    impl Upgrade {
        pub fn price(e: Env, _asset: Val, _timestamp: u64) -> Symbol {
            Symbol::new(&e, "garbage")
        }
    }
}

mod proxy {
    use super::*;
    #[contract]
    pub struct Proxy;
    #[contractimpl]
    impl Proxy {
        pub fn set(e: Env, dp: Val, data: Val) {
            Provider::set(e, dp, data);
        }
        pub fn decimals(e: Env, data_id: BytesN<32>) -> Val {
            assert_eq!(data_id, id(&e, 42));
            Provider::decimals(e)
        }
        pub fn latest_round(e: Env, data_id: BytesN<32>, decimals: u32) -> Val {
            assert_eq!(decimals, 18);
            assert_eq!(data_id, id(&e, 42));
            Provider::read_price_data(e)
        }
        pub fn get_round(e: Env, data_id: BytesN<32>, round_id: u64, decimals: u32) -> Val {
            assert_eq!(round_id, 9);
            if e.storage().instance().has(&5u32) {
                return chain(&e, 1, T);
            }
            Self::latest_round(e, data_id, decimals)
        }
        pub fn change_history(e: Env) {
            e.storage().instance().set(&5u32, &true);
        }
    }
}

use soroban_sdk::TryFromVal;

const THRESHOLD: u128 = 100_000_000_000_000_000_000;
const TS_MS: u64 = 101_000_000;
fn red(e: &Env, price: u128, ts: u64) -> Val {
    Data {
        price: U256::from_u128(e, price),
        package_timestamp: ts,
        write_timestamp: ts,
    }
    .into_val(e)
}
fn chain(e: &Env, answer: i128, timestamp: u64) -> Val {
    Round {
        answer: I256::from_i128(e, answer),
        round_id: 9,
        timestamp,
    }
    .into_val(e)
}
fn point(e: &Env, price: i128, timestamp: u64) -> Val {
    Point { price, timestamp }.into_val(e)
}
fn setup(w: &World) -> PriceEvent {
    let e = &w.e;
    let mut providers = soroban_sdk::Vec::new(e);
    for (asset, decimals, dp, answer) in [
        (
            PriceAsset::Reflector(Symbol::new(e, "MOCK")),
            14,
            14u32.into_val(e),
            point(e, 10_000_000_000_000_000, T),
        ),
        (
            PriceAsset::RedStone(String::from_str(e, "MOCK")),
            8,
            8u64.into_val(e),
            red(e, 10_000_000_000, TS_MS),
        ),
        (
            PriceAsset::Chainlink(id(e, 42)),
            18,
            18u32.into_val(e),
            chain(e, 100_000_000_000_000_000_000, T),
        ),
    ] {
        let contract = if matches!(asset, PriceAsset::Chainlink(_)) {
            e.register(proxy::Proxy, ())
        } else {
            e.register(Provider, ())
        };
        ProviderClient::new(e, &contract).set(&dp, &answer);
        let Some(Executable::Wasm(wasm_hash)) = contract.executable() else {
            panic!("missing provider")
        };
        let p = PriceProvider {
            contract,
            asset,
            decimals,
            wasm_hash,
        };
        w.o().set_price_provider(&p, &true);
        providers.push_back(p);
    }
    PriceEvent {
        providers,
        comparator: PriceComparator::Ge,
        threshold_wad: THRESHOLD,
        observed_at: T,
        max_age_secs: 60,
        capture_secs: 120,
        quorum: 2,
    }
}
fn listing(w: &World, n: u8, p: &PriceEvent) -> Listing {
    let mut l = w.listing(n, false);
    l.feed = Feed::PriceEvent(p.clone());
    l.question = bytes(
        &w.e,
        b"[DUMMY] Does the synthetic USD price meet the listed threshold?",
    );
    l.rules = bytes(&w.e, b"Use the pinned PriceEvent comparison at T only.");
    l.allow_list = vec![&w.e];
    l
}
fn list(w: &World, p: &PriceEvent) -> Id {
    let l = listing(w, 77, p);
    w.o().create_market(&l, &w.engine_args());
    l.market_id
}
fn provider(p: &PriceEvent, i: u32) -> Address {
    p.providers.get(i).unwrap().contract
}

#[test]
fn a_different_executable_at_the_approved_address_has_no_vote() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let p = setup(&w);
    let mid = list(&w, &p);
    let old = p.providers.get(0).unwrap();
    let new = e.upload(incompatible::Upgrade);
    assert_ne!(old.wasm_hash, new);
    ProviderClient::new(e, &old.contract).upgrade(&new);
    assert_eq!(old.contract.executable(), Some(Executable::Wasm(new)));
    let callee = incompatible::UpgradeClient::new(e, &old.contract);
    assert_eq!(callee.price(&().into_val(e), &T), Symbol::new(e, "garbage"));
    assert!(o
        .try_create_market(&listing(&w, 78, &p), &w.engine_args())
        .is_err());
    w.now(T);
    assert!(!o.propose_price(&mid));
    assert!(o.price_capture(&mid, &old.contract).is_none());
    assert!(o.price_capture(&mid, &provider(&p, 1)).is_some());
    assert!(o.price_capture(&mid, &provider(&p, 2)).is_some());
    assert_eq!(o.resolution(&mid).state, State::L1Pending);
    assert_eq!(w.engine().result(&mid), None);
}

#[test]
fn exact_equality_normalizes_three_abis_and_still_needs_the_bond_and_window() {
    for (op, outcome, y) in [
        (PriceComparator::Ge, 1, 1),
        (PriceComparator::Gt, 2, 0),
        (PriceComparator::Eq, 1, 1),
        (PriceComparator::Lt, 2, 0),
        (PriceComparator::Le, 1, 1),
    ] {
        let w = World::new();
        let o = w.o();
        let mut p = setup(&w);
        p.comparator = op;
        let mid = list(&w, &p);
        assert!(o.try_request_early_check(&mid).is_err());
        assert_eq!(o.try_propose_price(&mid), Err(Ok(Error::TooEarly)));
        w.now(T);
        o.watchdog_heartbeat(&w.watchdog);
        w.e.set_auths(&[]);
        assert!(o.propose_price(&mid));
        assert!(!o.propose_price(&mid));
        let r = o.resolution(&mid);
        assert_eq!(
            (r.path, r.state, r.proposed),
            (Path::L1, State::Proposed, outcome)
        );
        assert_ne!(r.evidence_hash, id(&w.e, 0));
        for source in p.providers.iter() {
            let a = o.price_capture(&mid, &source.contract).unwrap();
            assert_eq!((a.price_wad, a.timestamp_ms), (THRESHOLD, TS_MS));
        }
        assert_eq!(w.engine().result(&mid), None);
        assert!(o.assert_proposal(&mid));
        assert!(!o.assert_proposal(&mid));
        let aid = o.resolution(&mid).assertion_id.unwrap();
        assert_eq!(w.v().status_of(&aid).expires_at, T + 60);
        let claim = std::string::String::from_utf8(w.v().claim_of(&aid).to_alloc_vec()).unwrap();
        assert!(claim.contains("PriceEvent"));
        assert_eq!(o.finalize_market(&mid), FinalizeStatus::NotReady);
        w.now(T + 60);
        assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
        assert_eq!(w.engine().result(&mid), Some(y));
        assert_eq!(o.treasury().total_outstanding, 0);
    }
}

#[test]
fn any_missing_stale_conflicting_or_malformed_answer_blocks_even_two_agreeing_votes() {
    for case in [
        "trap",
        "provider-error",
        "missing",
        "wrong-time",
        "disagree",
        "stale",
        "all-stale",
        "bad-ms",
        "bad-sec",
        "reversed-write",
        "wrong-round",
        "future",
        "garbage",
        "decimals",
        "negative",
        "overflow",
    ] {
        let w = World::new();
        let e = &w.e;
        let o = w.o();
        let p = setup(&w);
        let mid = list(&w, &p);
        let reflect = ProviderClient::new(e, &provider(&p, 0));
        let rs = ProviderClient::new(e, &provider(&p, 1));
        let link = ProviderClient::new(e, &provider(&p, 2));
        let update = |v| rs.set(&8u64.into_val(e), &v);
        let set = |v| reflect.set(&14u32.into_val(e), &v);
        match case {
            "trap" => reflect.trap(),
            "provider-error" => reflect.down(),
            "missing" => set(().into_val(e)),
            "wrong-time" => set(point(e, 10_000_000_000_000_000, T - 1)),
            "disagree" => update(red(e, 9_999_999_999, TS_MS)),
            "stale" => update(red(e, 10_000_000_000, TS_MS - 60_001)),
            "all-stale" => {
                set(point(e, 10_000_000_000_000_000, T - 61));
                update(red(e, 10_000_000_000, TS_MS - 61_000));
                link.set(
                    &18u32.into_val(e),
                    &chain(e, 100_000_000_000_000_000_000, T - 61),
                );
            }
            "bad-ms" => update(red(e, 10_000_000_000, T)),
            "bad-sec" => link.set(
                &18u32.into_val(e),
                &chain(e, 100_000_000_000_000_000_000, TS_MS),
            ),
            "reversed-write" => update(
                Data {
                    price: U256::from_u128(e, 10_000_000_000),
                    package_timestamp: TS_MS,
                    write_timestamp: TS_MS - 1,
                }
                .into_val(e),
            ),
            "wrong-round" => proxy::ProxyClient::new(e, &provider(&p, 2)).change_history(),
            "future" => update(red(e, 10_000_000_000, TS_MS + 1)),
            "garbage" => set(Symbol::new(e, "garbage").into_val(e)),
            "decimals" => rs.set(&9u64.into_val(e), &red(e, 10_000_000_000, TS_MS)),
            "negative" => link.set(&18u32.into_val(e), &chain(e, -1, T)),
            _ => update(red(e, u128::MAX, TS_MS)),
        }
        w.now(T + 1);
        assert!(!o.propose_price(&mid), "{case}");
        assert!(!o.assert_proposal(&mid));
        assert_eq!(o.resolution(&mid).state, State::L1Pending);
        assert_eq!(w.engine().result(&mid), None);
        w.now(T + 900);
        let r = w.report(&mid, 1);
        assert!(o
            .try_submit_signed_report(&r, &w.report_sigs(&r), &None)
            .is_err());
        assert!(!o.escalate_to_l2(&mid));
        assert!(!o.open_after_deadline(&mid));
        assert!(o
            .try_propose_permissionless(&mid, &w.bob, &1, &uri(e), &id(e, 5))
            .is_err());
        w.now(T + u64::from(VOID));
        assert!(!o.propose_price(&mid));
        assert!(o.void_market(&mid));
        assert_eq!(w.engine().result(&mid), Some(2));
        assert_eq!(o.treasury().total_committed, 0);
    }
}

#[test]
fn first_valid_capture_survives_a_changed_latest_and_a_later_permissionless_call() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let p = setup(&w);
    let mid = list(&w, &p);
    let source = provider(&p, 1);
    let redstone = ProviderClient::new(e, &source);
    assert_eq!(o.try_capture_price(&mid, &source), Err(Ok(Error::TooEarly)));
    w.now(T);
    redstone.set(&8u64.into_val(e), &red(e, 10_000_000_000, TS_MS - 60_001));
    assert!(!o.capture_price(&mid, &source));
    assert!(o.price_capture(&mid, &source).is_none());
    redstone.set(&8u64.into_val(e), &red(e, 10_000_000_000, TS_MS - 60_000));
    e.set_auths(&[]);
    assert!(o.capture_price(&mid, &source));
    redstone.set(&8u64.into_val(e), &red(e, 1, TS_MS));
    assert!(!o.capture_price(&mid, &source));
    let a = o.price_capture(&mid, &source).unwrap();
    assert_eq!((a.timestamp_ms, a.price_wad), (TS_MS - 60_000, THRESHOLD));
    w.now(T + 120);
    assert!(o.capture_price(&mid, &provider(&p, 2)));
    w.now(T + 3600);
    assert!(o.propose_price(&mid));
    assert_eq!(o.resolution(&mid).proposed, 1);
}

#[test]
fn late_capture_and_missing_history_do_not_use_a_current_quote() {
    for historical in [false, true] {
        let w = World::new();
        let o = w.o();
        let mut p = setup(&w);
        if historical {
            p.providers = vec![&w.e, p.providers.get(0).unwrap()];
            p.quorum = 1;
        }
        let mid = list(&w, &p);
        w.now(T + 90_000);
        if historical {
            ProviderClient::new(&w.e, &provider(&p, 0))
                .set(&14u32.into_val(&w.e), &().into_val(&w.e));
        } else {
            assert!(!o.capture_price(&mid, &provider(&p, 1)));
        }
        assert!(!o.propose_price(&mid));
        assert_eq!(o.resolution(&mid).state, State::L1Pending);
        assert_eq!(w.engine().result(&mid), None);
    }
}

#[test]
fn a_disputed_price_cannot_be_replaced_by_a_committee_or_a_public_proposer() {
    let w = World::new();
    let o = w.o();
    let p = setup(&w);
    let mid = list(&w, &p);
    w.now(T);
    assert!(o.propose_price(&mid));
    assert!(o.assert_proposal(&mid));
    let aid = o.resolution(&mid).assertion_id.unwrap();
    w.v().dispute(&aid, &w.bob);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Disputed);
    w.v().arbiter_resolve(&aid, &false);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Rejected);
    w.now(T + 3600);
    let review = w.review(&mid, 2);
    assert!(o
        .try_submit_reviewed_proposal(&review, &uri(&w.e), &w.review_sigs(&review))
        .is_err());
    assert!(!o.open_after_deadline(&mid));
    assert!(!o.propose_price(&mid));
    assert_eq!(w.engine().result(&mid), None);
    w.now(T + u64::from(VOID));
    assert!(o.void_market(&mid));
    assert_eq!(w.engine().result(&mid), Some(2));
}

#[test]
fn testnet_governance_and_immutable_price_source_are_checked_at_listing() {
    let w = World::new();
    let o = w.o();
    let p = setup(&w);
    let one = p.providers.get(0).unwrap();
    let create = |p: &PriceEvent| o.try_create_market(&listing(&w, 77, p), &w.engine_args());
    for change in 0..8 {
        let mut bad = p.clone();
        match change {
            0 => bad.quorum = 0,
            1 => bad.quorum = 4,
            2 => bad.observed_at = T + 1,
            3 => bad.capture_secs = 0,
            4 => bad.capture_secs = 301,
            5 => bad.threshold_wad = 0,
            6 => bad.providers.set(2, one.clone()),
            _ => bad.providers.set(
                0,
                PriceProvider {
                    wasm_hash: id(&w.e, 9),
                    ..one.clone()
                },
            ),
        }
        assert!(create(&bad).is_err());
    }
    w.e.set_auths(&[]);
    assert!(o.try_set_price_provider(&one, &false).is_err());
    w.e.mock_all_auths();
    o.set_price_provider(&one, &false);
    assert!(create(&p).is_err());
    assert_eq!(o.treasury().total_committed, 0);
    o.set_price_provider(&one, &true);
    let net = w.e.ledger().network_id();
    w.e.ledger().set_network_id([0; 32]);
    assert!(create(&p).is_err());
    assert!(o.try_set_price_provider(&one, &true).is_err());
    w.e.ledger().set_network_id(net.to_array());
    let mid = list(&w, &p);
    let mut other = p.clone();
    other.threshold_wad = THRESHOLD + 1;
    let l = listing(&w, 78, &other);
    o.create_market(&l, &w.engine_args());
    assert_ne!(o.market(&mid).spec_hash, o.market(&l.market_id).spec_hash);
    assert_ne!(
        w.engine().listed(&mid).source_hash,
        w.engine().listed(&l.market_id).source_hash
    );
    o.set_price_provider(&one, &false);
    w.now(T);
    assert!(o.propose_price(&mid));
    assert!(o.propose_price(&l.market_id));
    assert_eq!(o.resolution(&l.market_id).proposed, 2);
}
