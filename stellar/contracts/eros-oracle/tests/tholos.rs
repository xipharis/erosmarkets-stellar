//! DUMMY local claims against the upstream Tholos WASM and real seven-decimal SAC.
#[allow(dead_code)]
mod support;
use eros_oracle::*;
use eros_venue::VenueClient;
use soroban_sdk::{
    contractclient, testutils::Address as _, token::StellarAssetClient, Address, Env,
};
use support::*;

#[allow(dead_code)]
#[contractclient(name = "CommitteeClient")]
trait Committee {
    fn finalize(env: Env, caller: Address, id: u64) -> bool;
    fn reclaim_stalled_dispute(env: Env, caller: Address, id: u64);
    fn set_paused(env: Env, paused: bool);
    fn update_resolvers(env: Env, members: soroban_sdk::Vec<Address>);
    fn propose_admin(env: Env, admin: Address);
    fn accept_admin(env: Env);
    fn set_bond_amount(env: Env, amount: i128);
    fn initialize(
        env: Env,
        token: Address,
        bond_amount: i128,
        window: u64,
        resolvers: soroban_sdk::Vec<Address>,
        reward: u32,
    );
    fn resolve(env: Env, resolver: Address, id: u64, agrees_with_asserter: bool) -> Option<bool>;
    fn dispute(env: Env, disputer: Address, id: u64);
    fn assert_outcome(env: Env, asserter: Address, outcome: bool) -> u64;
}

fn setup(w: &World) -> [Address; 3] {
    // SDK debug snapshots of nested calls use a separate shadow budget.
    // The transaction budget below remains at the actual testnet limits.
    let e = &w.e;
    let code = std::fs::read(std::env::var("THOLOS_TEST_WASM").unwrap()).unwrap();
    let hash = e.deployer().upload_contract_wasm(code.as_slice());
    let members = [
        Address::generate(e),
        Address::generate(e),
        Address::generate(e),
    ];
    let v = VenueClient::new(e, &w.venue);
    for secs in [60, 180] {
        let resolvers = soroban_sdk::Vec::from_slice(e, &members);
        let t = v.add_tholos_route(&hash, &secs, &BOND, &resolvers, &300);
        assert_eq!(v.tholos_for(&secs), Some(t));
        assert!(v
            .try_add_tholos_route(&hash, &secs, &BOND, &resolvers, &300)
            .is_err());
    }
    assert!(v.try_tholos_for(&90).is_err());

    let resolvers = soroban_sdk::Vec::from_slice(e, &members);
    v.add_tholos_route(&hash, &90, &BOND, &resolvers, &300);
    for (secs, bond) in [(60, 2_000_001), (60, 1_000_000), (180, 3_000_000)] {
        v.add_tholos_route(&hash, &secs, &bond, &resolvers, &300);
    }
    // Each route registration and each market call is a separate transaction.
    e.cost_estimate()
        .budget()
        .reset_limits(400_000_000, 41_943_040);
    e.host()
        .set_shadow_budget_limits(2_000_000_000, 512 * 1024 * 1024)
        .unwrap();
    members
}

fn listing(w: &World, n: u8, feed: bool) -> Listing {
    let mut l = w.listing(n, feed);
    l.oi_cap_lots = 12_346;
    l.venue.min_bond = BOND;
    l
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn treasury_bond_and_committee_vote_control_the_verdict() {
    for truthful in [false, true] {
        let w = World::new();
        let e = &w.e;
        let [a, b, _] = setup(&w);
        let v = w.v();
        let o = w.o();
        let mut l = listing(&w, 1, true);
        l.question = bytes(e, b"DUMMY test of Tholos?");
        o.create_market(&l, &w.engine_args());
        let mid = &l.market_id;
        w.now(T + 900);
        o.request_resolution(mid);
        w.submit(&w.report(mid, 1));
        o.watchdog_heartbeat(&w.watchdog);
        e.set_auths(&[]);
        assert!(o.assert_proposal(mid));
        let resources = e.cost_estimate().resources();
        assert!(resources.instructions <= 400_000_000 && resources.mem_bytes <= 41_943_040);
        assert!((1..=16_384).contains(&resources.contract_events_size_bytes));
        assert!((1..=132_096).contains(&resources.write_bytes));
        println!("Tholos assert {resources:?}");
        let id = o.resolution(mid).assertion_id.unwrap();
        let (t, n) = v.tholos_case(&id).unwrap();
        assert_eq!(v.tholos_for(&60), Some(t.clone()));
        let c = CommitteeClient::new(e, &t);
        assert_eq!(w.balance(&w.venue), i128::from(BOND) * 10);
        assert!(!v.try_settle(&id));
        use soroban_sdk::{
            testutils::{MockAuth, MockAuthInvoke},
            IntoVal,
        };
        // A wallet signing a direct upstream call cannot create a receipt.
        let wallet = |fn_name: &str, args| {
            e.mock_auths(&[MockAuth {
                address: &w.bob,
                invoke: &MockAuthInvoke {
                    contract: &t,
                    fn_name,
                    args,
                    sub_invokes: &[],
                },
            }])
        };
        wallet("dispute", (&w.bob, n).into_val(e));
        assert!(c.try_dispute(&w.bob, &n).is_err());
        wallet("assert_outcome", (&w.bob, true).into_val(e));
        assert!(c.try_assert_outcome(&w.bob, &true).is_err());
        e.mock_all_auths();
        v.dispute(&id, &w.bob);
        assert_eq!(w.balance(&w.venue), i128::from(BOND) * 20);
        assert!(v.try_arbiter_resolve(&id, &!truthful).is_err());
        assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
        assert_eq!(c.resolve(&a, &n, &truthful), None);
        assert!(!v.try_settle(&id));
        assert!(c.try_resolve(&a, &n, &truthful).is_err());
        let asset = StellarAssetClient::new(e, &w.token);
        if !truthful {
            asset.set_authorized(&w.bob, &false);
        }
        assert_eq!(c.resolve(&b, &n, &truthful), Some(truthful));
        e.set_auths(&[]);
        assert_eq!(
            o.finalize_market(mid),
            if truthful {
                FinalizeStatus::Final
            } else {
                FinalizeStatus::Rejected
            }
        );
        let status = v.status_of(&id);
        assert!(status.settled);
        assert_eq!(status.truthful, truthful);
        assert_eq!(
            w.engine().result(mid),
            if truthful { Some(1) } else { None }
        );
        assert_eq!(o.treasury().total_outstanding, 0);
        assert!(!v.try_settle(&id));
        if !truthful {
            assert_eq!(status.unpaid, u128::from(2 * BOND - BOND / 2));
            assert_eq!(
                w.balance(&w.venue),
                i128::try_from(status.unpaid)
                    .unwrap()
                    .checked_mul(10)
                    .unwrap()
            );
            e.mock_all_auths();
            asset.set_authorized(&w.bob, &true);
            v.claim_unpaid(&id);
        }
        assert_eq!(w.balance(&w.venue), 0);
    }
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn simultaneous_bonds_and_deadlines_remain_independent() {
    let w = World::new();
    let e = &w.e;
    setup(&w);
    let v = w.v();
    let post = |n, bond, secs| {
        v.assert_outcome(&id(e, n), &w.alice, &0, &bytes(e, b"DUMMY"), &secs, &bond)
    };
    let initial = w.balance(&w.alice);
    let x = post(1, 2_000_001, 60);
    let y = post(2, 1_000_000, 60);
    let z = post(3, 3_000_000, 180);
    w.now(1059);
    assert!(!v.try_settle(&x));
    assert!(v.try_dispute(&x, &w.alice).is_err());
    v.dispute(&x, &w.bob);
    assert_eq!(w.balance(&w.venue), 80_000_020);
    w.now(1060);
    assert!(v.try_dispute(&y, &w.bob).is_err());
    e.set_auths(&[]);
    assert!(v.try_settle(&y));
    assert!(!v.try_settle(&z));
    w.now(1180);
    assert!(v.try_settle(&z));
    assert!(!v.try_settle(&x));
    assert_eq!(w.balance(&w.alice), initial - 20_000_010);
    assert_eq!(w.balance(&w.venue), 40_000_020);
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn only_watchdog_can_spend_a_treasury_counterbond() {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let w = World::new();
    let e = &w.e;
    let [a, b, _] = setup(&w);
    let o = w.o();
    let mut l = listing(&w, 7, false);
    l.question = bytes(e, b"DUMMY public claim?");
    o.create_market(&l, &w.engine_args());
    let mid = &l.market_id;
    w.now(T + 120);
    o.halt_scheduled(mid);
    o.open_after_deadline(mid);
    let id = o.propose_permissionless(mid, &w.bob, &1, &uri(e), &id(e, 4));
    let (t, n) = w.v().tholos_case(&id).unwrap();
    let c = CommitteeClient::new(e, &t);
    e.set_auths(&[]);
    assert!(o.try_dispute_via_venue(mid).is_err());
    assert_eq!(o.treasury().open_dispute_bonds, 0);
    e.mock_auths(&[MockAuth {
        address: &w.watchdog,
        invoke: &MockAuthInvoke {
            contract: &w.oracle,
            fn_name: "dispute_via_venue",
            args: (mid,).into_val(e),
            sub_invokes: &[],
        },
    }]);
    o.dispute_via_venue(mid);
    assert_eq!(o.treasury().open_dispute_bonds, BOND);
    e.mock_all_auths();
    assert_eq!(c.resolve(&a, &n, &false), None);
    assert_eq!(c.resolve(&b, &n, &false), Some(false));
    e.set_auths(&[]);
    assert_eq!(o.finalize_market(mid), FinalizeStatus::Rejected);
    assert!(o.close_dispute(mid, &id));
    assert_eq!(o.treasury().open_dispute_bonds, 0);
    assert_eq!(w.balance(&w.venue), 0);
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn listing_rejects_unregistered_terms_wrong_currency_and_unknown_upstream() {
    let w = World::new();
    let members = setup(&w);
    let e = &w.e;
    let v = VenueClient::new(e, &w.venue);
    let o = w.o();
    assert!(v
        .try_add_tholos_route(
            &id(e, 9),
            &61,
            &BOND,
            &soroban_sdk::Vec::from_slice(e, &members),
            &300
        )
        .is_err());
    for n in 1..=6 {
        let mut l = listing(&w, n, true);
        match n {
            1 => l.venue.min_bond += 1,
            2 => l.venue.liveness_l1 = 61,
            3 => l.venue.liveness_auto = 91,
            4 => l.venue.liveness_reviewed = 181,
            5 => l.venue.bond_currency = Address::generate(e),
            _ => l.oi_cap_lots += 1,
        }
        assert!(o.try_create_market(&l, &w.engine_args()).is_err());
        assert_eq!(o.treasury().total_committed, 0);
    }
    assert!(v
        .try_assert_outcome(
            &id(e, 1),
            &w.alice,
            &0,
            &bytes(e, b"DUMMY"),
            &60,
            &(BOND + 1)
        )
        .is_err());
    o.create_market(&listing(&w, 8, true), &w.engine_args());
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn direct_finalize_binds_id_claim_and_attempt_and_preserves_the_entire_bond() {
    let w = World::new();
    let e = &w.e;
    let members = setup(&w);
    let v = VenueClient::new(e, &w.venue);
    let mid = id(e, 8);
    let before = w.balance(&w.alice);
    let claim = bytes(e, b"DUMMY exact claim");
    let aid = v.assert_outcome(&mid, &w.alice, &4, &claim, &60, &BOND);
    let (up, n) = v.tholos_case(&aid).unwrap();
    let c = CommitteeClient::new(e, &up);
    assert_eq!(
        v.tholos_binding(&up, &n),
        Some((
            aid.clone(),
            mid.clone(),
            4,
            e.crypto().keccak256(&claim).to_bytes()
        ))
    );
    assert!(v
        .try_assert_outcome(&mid, &w.alice, &4, &bytes(e, b"altered"), &60, &BOND)
        .is_err());
    assert!(c
        .try_initialize(
            &w.token,
            &10,
            &59,
            &soroban_sdk::Vec::from_slice(e, &members),
            &100
        )
        .is_err());
    e.set_auths(&[]);
    assert!(c.try_set_paused(&true).is_err());
    assert!(c.try_propose_admin(&w.bob).is_err());
    assert!(c.try_set_bond_amount(&1).is_err());
    e.mock_all_auths();
    w.now(1059);
    assert!(c.try_finalize(&w.bob, &n).is_err());
    w.now(1060);
    let outsider = w.balance(&w.bob);
    assert!(c.finalize(&w.bob, &n));
    assert_eq!(w.balance(&w.bob), outsider);
    assert!(v.try_settle(&aid));
    assert!(!v.try_settle(&aid));
    assert_eq!(w.balance(&w.alice), before);
    let next = v.assert_outcome(&mid, &w.alice, &5, &claim, &60, &BOND);
    assert_ne!(v.tholos_case(&next), Some((up, n)));
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn stalled_and_paused_claims_allow_void_without_a_binary_outcome() {
    for mode in [
        "paused",
        "stalled",
        "direct_reclaim",
        "rotated",
        "untrusted_vote",
    ] {
        let w = World::new();
        let e = &w.e;
        let [a, b, _] = setup(&w);
        let o = w.o();
        let v = VenueClient::new(e, &w.venue);
        let l = listing(&w, 8, true);
        let mid = &l.market_id;
        o.create_market(&l, &w.engine_args());
        w.now(T + 900);
        o.request_resolution(mid);
        w.submit(&w.report(mid, 1));
        assert!(o.assert_proposal(mid));
        let aid = o.resolution(mid).assertion_id.unwrap();
        let (up, n) = v.tholos_case(&aid).unwrap();
        let c = CommitteeClient::new(e, &up);
        let bob = w.balance(&w.bob);
        let initial = o.treasury().assertion.checked_add(BOND).unwrap();
        // Force upstream admin mutations using host-only mock authorization.
        if mode == "paused" {
            c.set_paused(&true);
            assert!(v.try_dispute(&aid, &w.bob).is_err());
            assert_eq!(w.balance(&w.bob), bob);
        } else if mode == "untrusted_vote" {
            // A rotation before dispute changes Tholos' snapshot. A majority
            // of replacements still cannot release a binary result in Eros.
            let other = Address::generate(e);
            c.update_resolvers(&soroban_sdk::vec![e, other.clone()]);
            v.dispute(&aid, &w.bob);
            assert_eq!(c.resolve(&other, &n, &true), Some(true));
            assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
            assert!(!v.status_of(&aid).settled);
        } else {
            v.dispute(&aid, &w.bob);
            assert_eq!(c.resolve(&a, &n, &true), None);
            if mode == "rotated" {
                let stranger = Address::generate(e);
                c.propose_admin(&stranger);
                c.accept_admin();
                c.update_resolvers(&soroban_sdk::vec![e, stranger.clone()]);
                assert!(c.try_resolve(&stranger, &n, &true).is_err());
            }
            assert_eq!(c.resolve(&b, &n, &false), None);
            w.now(T + 1199);
            assert!(c.try_reclaim_stalled_dispute(&w.alice, &n).is_err());
            assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
            w.now(T + 1200);
            if mode == "direct_reclaim" {
                c.reclaim_stalled_dispute(&w.alice, &n);
                StellarAssetClient::new(e, &w.token).set_authorized(&w.bob, &false);
            }
            assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
            if mode == "direct_reclaim" {
                assert_eq!(w.balance(&w.venue), i128::from(BOND) * 10);
                StellarAssetClient::new(e, &w.token).set_authorized(&w.bob, &true);
                assert!(v.retry_refund(&aid));
            }
            assert!(!v.retry_refund(&aid));
            assert_eq!(w.balance(&w.bob), bob);
            assert_eq!(w.balance(&w.venue), 0);
        }
        assert_eq!(w.engine().result(mid), None);
        w.now(T + u64::from(VOID));
        assert!(o.void_market(mid));
        assert_eq!(w.engine().result(mid), Some(2));
        assert_eq!(o.treasury().total_outstanding, 0);
        if mode != "paused" && mode != "untrusted_vote" {
            assert_eq!(
                o.treasury().assertion,
                initial,
                "the original refunded bond remains assertion principal"
            );
            assert_eq!(o.skim(), 0);
        }
        assert!(!o.void_market(mid));
    }
}

// Fault injection only, using the pinned upstream storage schema. There is
// no external method that resets NextId or changes the initialized reward.
#[soroban_sdk::contracttype]
enum FaultKey {
    NextId,
    FinalizeRewardBps,
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn upstream_id_reuse_rolls_back_and_a_short_receipt_cannot_finalize() {
    let w = World::new();
    let e = &w.e;
    setup(&w);
    let o = w.o();
    let v = VenueClient::new(e, &w.venue);
    let market = listing(&w, 9, true);
    let mid = &market.market_id;
    o.create_market(&market, &w.engine_args());
    w.now(T + 900);
    o.request_resolution(mid);
    w.submit(&w.report(mid, 1));
    assert!(o.assert_proposal(mid));
    let aid = o.resolution(mid).assertion_id.unwrap();
    let (up, n) = v.tholos_case(&aid).unwrap();
    let binding = v.tholos_binding(&up, &n).unwrap();
    let before = w.balance(&w.alice);
    e.as_contract(&up, || {
        let s = e.storage().instance();
        assert_eq!(s.get::<_, u64>(&FaultKey::NextId), n.checked_add(1));
        s.set(&FaultKey::NextId, &n);
    });
    assert_eq!(
        v.try_assert_outcome(
            &id(e, 44),
            &w.alice,
            &7,
            &bytes(e, b"DUMMY replacement"),
            &180,
            &BOND
        ),
        Err(Ok(eros_venue::Error::Duplicate))
    );
    assert_eq!(w.balance(&w.alice), before);
    assert_eq!(v.tholos_binding(&up, &n).unwrap(), binding);
    e.as_contract(&up, || {
        let s = e.storage().instance();
        assert_eq!(s.get::<_, u32>(&FaultKey::FinalizeRewardBps), Some(0));
        s.set(&FaultKey::FinalizeRewardBps, &100u32);
    });
    w.now(T + 1080);
    // Corrupting a zero-reward instance sends a receipt to the finalizer
    // and leaves too little for the asserter. The escrow cannot pay out.
    assert!(CommitteeClient::new(e, &up).finalize(&w.alice, &n));
    assert_eq!(w.balance(&w.alice), before);
    assert_eq!(o.finalize_market(mid), FinalizeStatus::NotReady);
    assert!(!v.status_of(&aid).settled);
    assert_eq!(w.engine().result(mid), None);
    w.now(T + u64::from(VOID));
    assert!(o.void_market(mid));
    assert_eq!(w.engine().result(mid), Some(2));
    assert_eq!(w.balance(&w.venue), i128::from(BOND) * 10);
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn watchdog_can_challenge_a_treasury_claim_without_self_disputing() {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    for verdict in [None, Some(false), Some(true)] {
        let w = World::new();
        let e = &w.e;
        let [a, b, _] = setup(&w);
        let o = w.o();
        let v = w.v();
        let l = listing(&w, 9, true);
        let mid = &l.market_id;
        o.create_market(&l, &w.engine_args());
        let initial = o.treasury();
        let watchdog_balance = w.balance(&w.watchdog);
        let cash = w.balance(&w.oracle);
        w.now(T + 900);
        o.request_resolution(mid);
        w.submit(&w.report(mid, 1));
        assert!(o.assert_proposal(mid));
        let aid = o.resolution(mid).assertion_id.unwrap();
        let (t, n) = v.tholos_case(&aid).unwrap();
        let c = CommitteeClient::new(e, &t);
        e.set_auths(&[]);
        assert!(o.try_dispute_via_venue(mid).is_err());
        assert_eq!(o.treasury().open_dispute_bonds, 0);
        // Authorization of the treasury action alone cannot impersonate
        // the watchdog on the separate Tholos invocation.
        e.mock_auths(&[MockAuth {
            address: &w.watchdog,
            invoke: &MockAuthInvoke {
                contract: &w.oracle,
                fn_name: "dispute_via_venue",
                args: (mid,).into_val(e),
                sub_invokes: &[],
            },
        }]);
        assert!(o.try_dispute_via_venue(mid).is_err());
        assert_eq!(o.treasury().open_dispute_bonds, 0);
        assert_eq!(v.status_of(&aid).disputer, None);
        e.mock_auths(&[MockAuth {
            address: &w.watchdog,
            invoke: &MockAuthInvoke {
                contract: &w.oracle,
                fn_name: "dispute_via_venue",
                args: (mid,).into_val(e),
                sub_invokes: &[MockAuthInvoke {
                    contract: &t,
                    fn_name: "dispute",
                    args: (&w.watchdog, n).into_val(e),
                    sub_invokes: &[],
                }],
            },
        }]);
        o.dispute_via_venue(mid);
        assert_eq!(o.treasury().open_dispute_bonds, BOND);
        assert_eq!(v.status_of(&aid).disputer, Some(w.oracle.clone()));
        assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
        e.mock_all_auths();
        if let Some(truth) = verdict {
            assert_eq!(c.resolve(&a, &n, &truth), None);
            assert_eq!(c.resolve(&b, &n, &truth), Some(truth));
            e.set_auths(&[]);
            assert_eq!(
                o.finalize_market(mid),
                if truth {
                    FinalizeStatus::Final
                } else {
                    FinalizeStatus::Rejected
                }
            );
            assert_eq!(w.engine().result(mid), if truth { Some(1) } else { None });
            assert_eq!(w.balance(&w.oracle), cash - i128::from(BOND / 2) * 10);
        } else {
            e.set_auths(&[]);
            w.now(T + 1200);
            assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
            assert_eq!(w.balance(&w.oracle), cash);
            w.now(T + u64::from(VOID));
            assert!(o.void_market(mid));
            assert_eq!(w.engine().result(mid), Some(2));
        }
        assert!(o.close_dispute(mid, &aid));
        assert!(!o.close_dispute(mid, &aid));
        o.skim();
        assert_eq!(o.treasury().open_dispute_bonds, 0);
        if verdict.is_none() {
            assert_eq!(o.treasury().watchdog, initial.watchdog);
            assert_eq!(o.treasury().assertion, initial.assertion);
        }
        assert_eq!(w.balance(&w.watchdog), watchdog_balance);
        assert_eq!(w.balance(&w.venue), 0);
    }
}
