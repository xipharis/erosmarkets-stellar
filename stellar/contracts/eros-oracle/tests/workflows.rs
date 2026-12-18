//! Workflow ports of oracle-tests. A fixture forwards reports and a mock implements ResolvableMarket.
mod support;
use eros_oracle::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, U256,
};
use support::*;

#[test]
fn listing_is_atomic_and_pins_the_factory_and_checked_feed() {
    let w = World::new();
    let o = w.o();
    let l = w.listing(1, true);
    let e = &w.e;
    let a = w.engine_args();
    let mut bad = l.clone();
    bad.void_secs = 100;
    assert_eq!(o.try_create_market(&bad, &a), Err(Ok(Error::BadTimes)));
    o.set_provider(&bytes(e, HOST), &false);
    assert_eq!(o.try_create_market(&l, &a), Err(Ok(Error::BadAllowList)));
    o.set_provider(&bytes(e, HOST), &true);
    bad = l.clone();
    let Feed::Source(f) = &mut bad.feed else {
        panic!("expected feed")
    };
    f.auth_ref = id(e, 7);
    assert_eq!(o.try_create_market(&bad, &a), Err(Ok(Error::BadFeed)));
    o.set_auth_ref(&id(e, 7), &true);
    bad.ai.model_id_hashes.set(1, id(e, 1));
    assert_eq!(o.try_create_market(&bad, &a), Err(Ok(Error::BadAiConfig)));
    bad.ai = l.ai.clone();
    bad.venue.bond_currency = Address::generate(e);
    assert_eq!(
        o.try_create_market(&bad, &a),
        Err(Ok(Error::BadVenueConfig))
    );
    assert_eq!(o.treasury().total_committed, 0);
    let mid = w.list(1, true);
    assert_eq!(o.try_create_market(&l, &a), Err(Ok(Error::DuplicateMarket)));
    assert_eq!(o.treasury().total_committed, CAP);
    // Feed vector B.3 from eros-oracle-core.
    assert_eq!(
        o.market(&mid).spec_hash,
        BytesN::from_array(
            e,
            &[
                0x50, 0x66, 0x14, 0x63, 0x87, 0x5a, 0x7d, 0x2a, 0x9c, 0x9c, 0xa3, 0x78, 0xa3, 0xd4,
                0xd1, 0xee, 0x14, 0x1f, 0xef, 0x1d, 0x82, 0x09, 0x1e, 0xcd, 0x7a, 0xb3, 0x68, 0x29,
                0xea, 0x7f, 0x80, 0xcd
            ]
        )
    );
    let engine = w.engine().listed(&mid);
    assert_eq!(engine.token, w.token);
    assert_eq!(engine.scheduled_t, T);
    assert_eq!(engine.listed_at, 1000);
    assert_eq!(
        engine.fallback_price_wad,
        U256::from_u128(e, 500_000_000_000_000_000)
    );
    assert_eq!(engine.capture_grace_secs, 3600);
    assert!(engine.fallback_listed);
    assert_eq!(engine.rules_hash, e.crypto().keccak256(&l.rules).to_bytes());
    o.set_factory(&Address::generate(e));
    w.now(T + 1);
    assert!(o.halt_scheduled(&mid));
    assert_eq!(o.resolution(&mid).halted_at, T);
}

#[test]
fn scheduled_yes_and_no_require_bonds_and_atomic_engine_delivery() {
    for (outcome, y) in [(1, 1), (2, 0)] {
        let w = World::new();
        let o = w.o();
        let v = w.v();
        let mid = w.list(1, true);
        assert!(!o.halt_scheduled(&mid));
        w.now(T + 900);
        assert!(o.request_resolution(&mid));
        assert!(!o.request_resolution(&mid));
        let r = w.report(&mid, outcome);
        w.submit(&r);
        assert!(w.try_report(&r, &w.report_sigs(&r)).is_err());
        assert!(o
            .try_submit_signed_report(&r, &w.report_sigs(&r), &None)
            .is_err());
        assert_eq!(w.engine().result(&mid), None);
        o.watchdog_heartbeat(&w.watchdog);
        w.e.set_auths(&[]); // No wallet signature can paper over a missing contract authorization.
        assert!(o.assert_proposal(&mid));
        assert!(!o.assert_proposal(&mid));
        let aid = o.resolution(&mid).assertion_id.unwrap();
        let status = v.status_of(&aid);
        assert_eq!(status.bond, BOND);
        assert_eq!(status.expires_at, T + 960);
        let claim = String::from_utf8(v.claim_of(&aid).to_alloc_vec()).unwrap();
        assert!(claim.contains("https://api.example-sports.com/v1/events/evt_1"));
        assert!(!claim.contains("CRE"));
        assert_eq!(o.treasury().total_outstanding, BOND);
        assert_eq!(o.finalize_market(&mid), FinalizeStatus::NotReady);
        w.now(T + 960);
        w.engine().fail(&true);
        assert!(o.try_finalize_market(&mid).is_err());
        assert_eq!(o.resolution(&mid).state, State::Proposed);
        assert!(!v.status_of(&aid).settled);
        assert_eq!(w.balance(&w.venue), 13_728_760);
        w.engine().fail(&false);
        assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
        assert_eq!(o.finalize_market(&mid), FinalizeStatus::NotReady);
        assert_eq!(w.engine().result(&mid), Some(y));
        assert_eq!(o.treasury().assertion, 100_000_000);
        assert_eq!(o.treasury().total_outstanding, 0);
        assert_eq!(o.treasury().total_committed, 0);
        assert_eq!(w.balance(&w.venue), 0);
    }
}

#[test]
fn rejected_l1_escalates_to_a_threshold_review_and_never_retries_rejected_side() {
    let w = World::new();
    let o = w.o();
    let v = w.v();
    let mid = w.list(1, true);
    w.now(T + 900);
    o.request_resolution(&mid);
    w.submit(&w.report(&mid, 2));
    o.assert_proposal(&mid);
    let aid = o.resolution(&mid).assertion_id.unwrap();
    assert_eq!(v.status_of(&aid).expires_at, T + 1080); // no fresh heartbeat
    v.dispute(&aid, &w.bob);
    assert!(o.sync_assertion(&mid));
    assert!(!o.sync_assertion(&mid));
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Disputed);
    v.arbiter_resolve(&aid, &false);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Rejected);
    assert_eq!(w.balance(&w.bob), 10_006_864_380);
    assert_eq!(o.treasury().assertion, 98_627_124);
    assert_eq!(o.resolution(&mid).rejected_mask, 4);
    assert_eq!(w.engine().result(&mid), None);
    let no = w.review(&mid, 2);
    assert_eq!(
        o.try_submit_reviewed_proposal(&no, &uri(&w.e), &w.review_sigs(&no)),
        Err(Ok(Error::OutcomeNotAllowed))
    );
    let p = w.review(&mid, 1);
    let sigs = w.review_sigs(&p);
    let send = |s| o.try_submit_reviewed_proposal(&p, &uri(&w.e), &s);
    let a = sigs.get(0).unwrap();
    let b = sigs.get(1).unwrap();
    assert_eq!(
        send(vec![&w.e, a.clone()]),
        Err(Ok(Error::NotEnoughSignatures))
    );
    assert_eq!(
        send(vec![&w.e, a.clone(), a.clone()]),
        Err(Ok(Error::SignersNotSorted))
    );
    assert_eq!(
        send(vec![&w.e, b, a.clone()]),
        Err(Ok(Error::SignersNotSorted))
    );
    o.revoke_committee_member(&1, &a.signer);
    assert_eq!(send(sigs), Err(Ok(Error::NotCommitteeMember)));
    let other = sign(&w.e, &w.oracle, "reviewed", &p, &w.keys[1..]);
    o.submit_reviewed_proposal(&p, &uri(&w.e), &other);
    assert!(o.assert_proposal(&mid));
    w.now(T + 1080);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
    assert_eq!(w.engine().result(&mid), Some(1));
    assert_eq!(o.treasury().assertion, 98_627_124);
}

#[test]
fn rejected_yes_and_no_void_and_release_the_exclusive_lock() {
    let w = World::new();
    let o = w.o();
    let mut l = w.listing(1, false);
    l.group_id = id(&w.e, 20);
    l.group_exclusive = true;
    o.create_market(&l, &w.engine_args());
    let mid = l.market_id;
    w.now(T + 120);
    o.halt_scheduled(&mid);
    assert!(o.open_after_deadline(&mid));
    for y in [1, 2] {
        w.propose(&mid, y);
        o.assert_proposal(&mid);
        let aid = o.resolution(&mid).assertion_id.unwrap();
        w.v().dispute(&aid, &w.bob);
        w.v().arbiter_resolve(&aid, &false);
        assert_eq!(o.finalize_market(&mid), FinalizeStatus::Rejected);
        assert_eq!(o.group(&l.group_id).yes_lock_holder, None);
    }
    let r = o.resolution(&mid);
    assert!(r.voided);
    assert_eq!(r.outcome, 3);
    assert_eq!(r.rejected_mask, 6);
    assert_eq!(r.final_reason, 2);
    assert_eq!(w.engine().result(&mid), Some(2));
    assert_eq!(o.treasury().total_outstanding, 0);
}

#[test]
fn late_keeper_request_interval_and_timeouts_use_pinned_versions() {
    let w = World::new();
    let o = w.o();
    let mid = w.list(1, true);
    let plain = w.list(2, false);
    w.now(T + 899);
    assert!(o.halt_scheduled(&mid));
    assert!(!o.halt_scheduled(&mid));
    assert_eq!(o.try_request_resolution(&mid), Err(Ok(Error::TooEarly)));
    let mut g = globals();
    g.min_request_interval_secs = 300;
    assert_eq!(o.set_globals(&g), 2);
    assert_eq!(o.globals(&1).min_request_interval_secs, 60);
    assert_eq!(o.try_request_resolution(&plain), Err(Ok(Error::NoFeed)));
    assert!(o.halt_scheduled(&plain));
    assert_eq!(o.resolution(&plain).globals_version, 2);
    assert_eq!(o.resolution(&plain).l2_started_at, T);
    assert!(o.open_after_deadline(&plain));
    w.now(T + 900);
    assert!(o.request_resolution(&mid));
    w.now(T + 959);
    assert!(!o.request_resolution(&mid));
    w.now(T + 960);
    assert!(o.request_resolution(&mid));
    assert_eq!(o.resolution(&mid).request_count, 2);
    w.now(T + 21_599);
    assert!(!o.escalate_to_l2(&mid));
    w.now(T + 21_600);
    assert!(o.escalate_to_l2(&mid));
    assert!(!o.request_resolution(&mid));
    w.now(T + 21_719);
    assert!(!o.open_after_deadline(&mid));
    w.now(T + 21_720);
    assert!(o.open_after_deadline(&mid));
    let deadline = T + u64::from(VOID);
    assert_eq!(o.resolution(&mid).void_deadline, deadline);
    w.now(deadline - 179);
    assert_eq!(
        o.try_propose_permissionless(&mid, &w.bob, &1, &uri(&w.e), &id(&w.e, 7)),
        Err(Ok(Error::ExpiryAfterVoidDeadline))
    );
    assert!(!o.void_market(&mid));
    w.now(deadline);
    assert!(o.void_market(&mid));
    assert!(!o.void_market(&mid));
    assert_eq!(w.engine().result(&mid), Some(2));
    assert_eq!(o.resolution(&mid).final_reason, 3);
}

#[test]
fn early_checks_expire_and_review_halts_only_after_a_valid_quorum() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let mid = w.list(1, false);
    assert_eq!(
        o.try_request_early_check(&mid),
        Err(Ok(Error::EngineCallFailed))
    );
    w.engine().restrict(&true);
    e.set_auths(&[]);
    assert!(o.try_request_early_check(&mid).is_err());
    e.mock_all_auths();
    o.request_early_check(&mid);
    let mut p = w.panel(&mid);
    p.phase = 1;
    p.early_round = 1;
    p.labels = vec![e, 1, 2, 1];
    let send = |p: &PanelResult| o.try_submit_panel_result(p, &uri(e), &w.panel_sig(p));
    assert_eq!(send(&p), Ok(Ok(State::None)));
    o.request_early_check(&mid);
    assert_eq!(send(&p), Err(Ok(Error::BadPayload)));
    p.early_round = 2;
    w.now(1599);
    assert!(!o.expire_early(&mid));
    w.now(1600);
    assert_eq!(send(&p), Err(Ok(Error::WrongState)));
    assert!(o.expire_early(&mid));
    o.request_early_check(&mid);
    p.flags = 1;
    p.early_round = 3;
    assert_eq!(send(&p), Ok(Ok(State::EarlyReview)));
    let early = w.review(&mid, 1);
    w.now(2200);
    assert_eq!(
        o.try_submit_reviewed_proposal(&early, &uri(e), &w.review_sigs(&early)),
        Err(Ok(Error::WrongState))
    );
    assert!(o.expire_early(&mid));
    o.request_early_check(&mid);
    p.early_round = 4;
    assert_eq!(send(&p), Ok(Ok(State::EarlyReview)));
    assert_eq!(
        o.try_submit_reviewed_proposal(&early, &uri(e), &w.review_sigs(&early)),
        Err(Ok(Error::BadPayload))
    );
    w.propose(&mid, 1);
    let r = o.resolution(&mid);
    assert_eq!(r.halted_at, 2200);
    assert_eq!(r.void_deadline, T + u64::from(VOID));
    assert!(!o.open_after_deadline(&mid));
    assert!(o.assert_proposal(&mid));
    w.now(2380);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
    assert_eq!(w.engine().result(&mid), Some(1));
}

#[test]
fn panel_rejects_mutated_domains_revocations_and_replay_and_routes_not_yet() {
    let w = World::new();
    let o = w.o();
    let e = &w.e;
    let mid = w.list(1, false);
    let other = w.list(2, false);
    let third = w.list(3, false);
    let mut p = w.panel(&mid);
    o.set_category(&id(e, 6), &p.gate_hash, &200, &150, &true);
    w.now(T);
    for m in [&mid, &other, &third] {
        o.halt_scheduled(m);
    }
    let send = |p: &PanelResult, sig: &BytesN<64>| o.try_submit_panel_result(p, &uri(e), sig);
    let good = w.panel_sig(&p);
    assert!(send(&w.panel(&other), &good).is_err());
    let wrong = sign(
        e,
        &Address::generate(e),
        "panel",
        &p,
        std::slice::from_ref(&w.attestor),
    );
    assert!(send(&p, &wrong.get(0).unwrap().signature).is_err());
    use soroban_sdk::testutils::Ledger as _;
    let network = e.ledger().network_id().to_array();
    e.ledger().set_network_id([1; 32]);
    let other_network = w.panel_sig(&p);
    e.ledger().set_network_id(network);
    assert!(send(&p, &other_network).is_err());
    let mut mutated = good.clone();
    mutated.set(0, mutated.get(0).unwrap() ^ 1);
    assert!(send(&p, &mutated).is_err());
    p.labels = vec![e, 4, 1, 4];
    assert_eq!(
        o.try_submit_panel_proposal(&p, &uri(e), &w.panel_sig(&p)),
        Err(Ok(Error::GateClosed))
    );
    assert_eq!(send(&p, &w.panel_sig(&p)), Ok(Ok(State::L2Pending)));
    assert_eq!(send(&p, &w.panel_sig(&p)), Err(Ok(Error::AlreadySubmitted)));
    p.labels = vec![e, 1, 1, 1];
    assert_eq!(send(&p, &good), Ok(Ok(State::Proposed)));
    assert_eq!(o.resolution(&mid).path, Path::L2Auto);
    assert_eq!(send(&p, &good), Err(Ok(Error::WrongState)));
    o.watchdog_heartbeat(&w.watchdog);
    assert!(o.assert_proposal(&mid));
    assert_eq!(
        w.v()
            .status_of(&o.resolution(&mid).assertion_id.unwrap())
            .expires_at,
        T + 90
    );
    w.now(T + 1);
    o.set_category(&id(e, 6), &p.gate_hash, &200, &150, &true);
    let after_halt = w.panel(&other);
    assert_eq!(
        send(&after_halt, &w.panel_sig(&after_halt)),
        Ok(Ok(State::Review))
    );
    o.revoke_attestor(&1);
    let revoked = w.panel(&third);
    assert_eq!(
        send(&revoked, &w.panel_sig(&revoked)),
        Err(Ok(Error::BadSignature))
    );
}

#[test]
fn signed_report_requires_live_pinned_signers_workflow_spec_and_observation() {
    let w = World::new();
    let o = w.o();
    let e = &w.e;
    let mid = w.list(1, true);
    let later = w.list(2, true);
    w.now(T + 900);
    o.halt_scheduled(&mid);
    let mut next = w.trust();
    next.workflow_ids = vec![e, id(e, 99)];
    let set = w.cre_set(next);
    o.activate_trust_set(&set);
    o.halt_scheduled(&later);
    assert_eq!(o.resolution(&mid).trust_set_id, 1);
    assert_eq!(o.resolution(&later).trust_set_id, 2);
    let mut r = w.report(&mid, 1);
    let send = |r: &Report| w.try_report(r, &w.report_sigs(r));
    for t in [T + 899, T + 901] {
        r.observed_at = t;
        assert_eq!(send(&r), Err(Ok(Error::BadReport)));
    }
    r.observed_at = T + 900;
    r.spec_hash = id(e, 1);
    assert_eq!(send(&r), Err(Ok(Error::BadReport)));
    r = w.report(&mid, 3);
    assert_eq!(send(&r), Err(Ok(Error::BadReport)));
    r.outcome = 2;
    let sigs = w.report_sigs(&r);
    let first = sigs.get(0).unwrap();
    assert_eq!(
        w.try_report(&r, &vec![e, first.clone()]),
        Err(Ok(Error::NotEnoughSignatures))
    );
    assert_eq!(
        w.try_report(&r, &vec![e, first.clone(), first.clone()]),
        Err(Ok(Error::SignersNotSorted))
    );
    r.outcome = 1;
    assert!(w.try_report(&r, &sigs).is_err());
    o.revoke_workflow_id(&1, &r.workflow_id);
    assert_eq!(send(&r), Err(Ok(Error::WrongWorkflow)));
    r.workflow_id = id(e, 11);
    o.revoke_reporter(&1, &first.signer);
    assert_eq!(send(&r), Err(Ok(Error::NotReporter)));
    let live = sign(e, &w.oracle, "report", &r, &w.reporter_keys[1..]);
    w.try_report(&r, &live).unwrap().unwrap();
    let mut new = w.report(&later, 1);
    assert_eq!(send(&new), Err(Ok(Error::BadReport)));
    new.trust_set_id = set;
    new.workflow_id = id(e, 99);
    w.submit(&new);
    assert_eq!(o.resolution(&later).state, State::Proposed);
}

#[test]
fn sim_requires_authenticated_relayer_and_signatures_and_lock_is_permanent() {
    let w = World::new();
    let o = w.o();
    let e = &w.e;
    let mid = w.list(1, true);
    let later = w.list(2, true);
    let mut s = w.trust();
    s.production = false;
    let sim = w.cre_set(s.clone());
    o.activate_trust_set(&sim);
    assert_eq!(
        o.try_lock_production(),
        Err(Ok(Error::ProductionSetRequired))
    );
    w.now(T + 900);
    o.halt_scheduled(&mid);
    o.halt_scheduled(&later);
    let mut r = w.report(&mid, 1);
    r.trust_set_id = sim;
    let sender = Some(w.bob.clone());
    let send = |r: &Report| o.try_submit_signed_report(r, &w.report_sigs(r), &sender);
    assert_eq!(send(&r), Err(Ok(Error::Unauthorized)));
    o.set_sim_relayer(&w.bob, &true);
    assert_eq!(
        w.try_report(&r, &vec![e]),
        Err(Ok(Error::NotEnoughSignatures))
    );
    e.set_auths(&[]);
    assert!(send(&r).is_err());
    e.mock_all_auths();
    // Even a previously allowlisted and authenticated wallet cannot deliver directly.
    assert_eq!(send(&r), Err(Ok(Error::Unauthorized)));
    w.submit(&r);
    o.activate_trust_set(&1);
    o.revoke_workflow_id(&1, &id(e, 10));
    o.revoke_workflow_id(&1, &id(e, 11));
    assert_eq!(
        o.try_lock_production(),
        Err(Ok(Error::ProductionSetRequired))
    );
    let prod = o.create_trust_set(&w.trust());
    o.activate_trust_set(&prod);
    o.lock_production();
    r.market_id = later;
    assert_eq!(
        w.try_report(&r, &w.report_sigs(&r)),
        Err(Ok(Error::SimModeOff))
    );
    assert_eq!(
        o.try_set_sim_relayer(&w.bob, &true),
        Err(Ok(Error::SimModeOff))
    );
    assert_eq!(o.try_activate_trust_set(&sim), Err(Ok(Error::SimModeOff)));
    assert_eq!(o.try_create_trust_set(&s), Err(Ok(Error::SimModeOff)));
}

#[test]
fn held_team_payout_credits_only_after_collection_and_a_separate_settlement_is_honored() {
    let w = World::new();
    let o = w.o();
    let v = w.v();
    let mid = w.list(1, true);
    let asset = StellarAssetClient::new(&w.e, &w.token);
    w.now(T + 900);
    o.request_resolution(&mid);
    w.submit(&w.report(&mid, 1));
    o.assert_proposal(&mid);
    let aid = o.resolution(&mid).assertion_id.unwrap();
    asset.set_authorized(&w.oracle, &false);
    w.now(T + 1080);
    assert!(v.try_settle(&aid));
    assert_eq!(v.status_of(&aid).unpaid, u128::from(BOND));
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
    assert_eq!(o.treasury().assertion, 98_627_124);
    assert_eq!(o.treasury().total_outstanding, 0);
    assert_eq!(w.engine().result(&mid), Some(1));
    assert!(o.try_recover_payout(&mid, &aid).is_err());
    asset.set_authorized(&w.oracle, &true);
    w.e.set_auths(&[]);
    assert!(o.recover_payout(&mid, &aid));
    assert!(!o.recover_payout(&mid, &aid));
    assert_eq!(o.treasury().assertion, 100_000_000);
    assert_eq!(w.balance(&w.oracle), 1_100_000_000);
    assert_eq!(o.skim(), 0);
}

#[test]
fn watchdog_limits_stuck_bonds_and_void_priority() {
    let w = World::new();
    let o = w.o();
    let first = w.list(1, false);
    let second = w.list(2, false);
    w.now(T + 120);
    for mid in [&first, &second] {
        o.halt_scheduled(mid);
        o.open_after_deadline(mid);
        w.propose(mid, 2);
        o.assert_proposal(mid);
    }
    let aid = o.resolution(&first).assertion_id.unwrap();
    o.dispute_via_venue(&first);
    assert_eq!(
        o.try_dispute_via_venue(&first),
        Err(Ok(Error::NoLiveAssertion))
    );
    assert_eq!(
        o.try_dispute_via_venue(&second),
        Err(Ok(Error::TooManyOpenDisputes))
    );
    assert_eq!(o.treasury().open_dispute_bonds, BOND);
    assert_eq!(o.treasury().watchdog, 8_627_124);
    assert_eq!(o.finalize_market(&first), FinalizeStatus::Disputed);
    assert!(!o.close_dispute(&first, &aid));
    assert!(o.try_close_dispute(&second, &aid).is_err());
    w.now(T + u64::from(VOID));
    // At the deadline apply a settleable assertion before considering INVALID.
    assert!(o.void_market(&second));
    assert_eq!(w.engine().result(&second), Some(0));
    assert!(!o.resolution(&second).voided);
    assert!(o.void_market(&first));
    assert_eq!(w.engine().result(&first), Some(2));
    assert!(o.close_dispute(&first, &aid));
    assert!(!o.close_dispute(&first, &aid));
    let t = o.treasury();
    assert_eq!(
        (
            t.open_disputes,
            t.open_dispute_bonds,
            t.total_outstanding,
            t.total_committed
        ),
        (0, 0, 0, 0)
    );
    assert_eq!(t.assertion, 98_627_124);
    assert_eq!(o.skim(), 0);
    w.v().arbiter_resolve(&aid, &true);
    assert!(w.v().try_settle(&aid));
    assert_eq!(o.skim(), 2_059_314);
    assert_eq!(o.finalize_market(&first), FinalizeStatus::NotReady);
    assert_eq!(w.engine().result(&first), Some(2));
}

#[test]
fn exclusive_group_serializes_yes_and_permissionless_reward_iou_is_paid_once() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let mut l = w.listing(1, false);
    l.group_id = id(e, 30);
    l.group_exclusive = true;
    o.create_market(&l, &w.engine_args());
    let one = l.market_id.clone();
    let two = id(e, 2);
    l.market_id = two.clone();
    l.group_exclusive = false;
    assert_eq!(
        o.try_create_market(&l, &w.engine_args()),
        Err(Ok(Error::GroupMismatch))
    );
    l.group_exclusive = true;
    o.create_market(&l, &w.engine_args());
    w.now(T + 120);
    for m in [&one, &two] {
        o.halt_scheduled(m);
        o.open_after_deadline(m);
        w.propose(m, 1);
    }
    assert!(o.assert_proposal(&one));
    assert!(!o.assert_proposal(&two));
    assert_eq!(o.group(&l.group_id).yes_lock_holder, Some(one.clone()));
    w.now(T + 300);
    o.finalize_market(&one);
    assert!(!o.assert_proposal(&two));
    assert_eq!(o.resolution(&two).state, State::Review);
    assert_eq!(o.group(&l.group_id).final_yes, Some(one));
    assert!(!o.open_after_deadline(&two));
    w.now(T + 600);
    assert!(o.open_after_deadline(&two));
    let public = |y| o.try_propose_permissionless(&two, &w.bob, &y, &uri(e), &id(e, 91));
    assert_eq!(public(1), Err(Ok(Error::GroupYesTaken)));
    let aid = public(2).unwrap().unwrap();
    assert_eq!(w.v().status_of(&aid).asserter, w.bob);
    assert_eq!(w.balance(&w.bob), 9_986_271_240);
    assert_eq!(o.treasury().total_outstanding, 0);
    w.now(T + 780);
    o.finalize_market(&two);
    assert_eq!(w.engine().result(&two), Some(0));
    assert_eq!(w.balance(&w.bob), 10_000_000_000);
    assert_eq!(o.owed(&w.bob), 100);
    assert_eq!(o.try_claim_owed(&w.bob), Err(Ok(Error::InsufficientLedger)));
    o.deposit(&w.alice, &Ledger::Reward, &100);
    assert_eq!(o.claim_owed(&w.bob), 100);
    assert_eq!(o.claim_owed(&w.bob), 0);
    assert_eq!(w.balance(&w.bob), 10_000_001_000);
}

#[test]
fn direct_transfers_ledger_caps_and_withdrawals_respect_commitments() {
    let w = World::new();
    let o = w.o();
    let first = w.list(1, true);
    w.e.set_auths(&[]);
    assert!(o.try_withdraw(&Ledger::Assertion, &w.bob, &1).is_err());
    assert!(o.try_deposit(&w.bob, &Ledger::Reward, &1).is_err());
    assert!(o.try_set_globals(&globals()).is_err());
    assert!(o.try_revoke_watchdog(&1).is_err());
    w.e.mock_all_auths();
    o.withdraw(&Ledger::Assertion, &w.bob, &97_776_000);
    assert_eq!(
        o.try_withdraw(&Ledger::Assertion, &w.bob, &1),
        Err(Ok(Error::BelowCommitments))
    );
    assert_eq!(
        o.try_create_market(&w.listing(2, true), &w.engine_args()),
        Err(Ok(Error::BelowCommitments))
    );
    TokenClient::new(&w.e, &w.token).transfer(&w.bob, &w.oracle, &12_349);
    assert_eq!(o.skim(), 1234);
    assert_eq!(o.skim(), 0);
    assert_eq!(o.treasury().watchdog, 10_001_234);
    o.set_limits(&1_372_875, &1);
    w.now(T + 900);
    o.request_resolution(&first);
    w.submit(&w.report(&first, 1));
    assert_eq!(
        o.try_assert_proposal(&first),
        Err(Ok(Error::PerMarketCapExceeded))
    );
    assert_eq!(o.treasury().assertion, CAP);
    o.set_limits(&BOND, &1);
    assert!(o.assert_proposal(&first));
    assert_eq!(o.commitment(&first).outstanding, BOND);
    assert_eq!(o.skim(), 0);
}

#[test]
fn roles_revocations_and_freshness_are_set_specific() {
    let w = World::new();
    let o = w.o();
    let mut invalid = w.trust();
    invalid.committee.set(0, invalid.committee.get(1).unwrap());
    assert_eq!(
        o.try_create_trust_set(&invalid),
        Err(Ok(Error::BadTrustSet))
    );
    invalid = w.trust();
    invalid.report_threshold = 4;
    assert_eq!(
        o.try_create_trust_set(&invalid),
        Err(Ok(Error::BadTrustSet))
    );
    let next = o.create_trust_set(&w.trust());
    let mid = w.list(1, true);
    w.now(T + 900);
    o.request_resolution(&mid);
    o.activate_trust_set(&next);
    w.submit(&w.report(&mid, 2));
    o.revoke_watchdog(&1);
    o.revoke_watchdog(&1);
    o.watchdog_heartbeat(&w.watchdog);
    assert_eq!(o.watchdog(&w.watchdog).sets, 1);
    o.assert_proposal(&mid);
    let aid = o.resolution(&mid).assertion_id.unwrap();
    assert_eq!(w.v().status_of(&aid).expires_at, T + 1080);
    assert_eq!(o.try_dispute_via_venue(&mid), Err(Ok(Error::Unauthorized)));
    o.revoke_watchdog(&next);
    assert_eq!(
        o.try_watchdog_heartbeat(&w.watchdog),
        Err(Ok(Error::Unauthorized))
    );
}

#[test]
fn keeper_calls_commit_independently_and_funded_rewards_pay_immediately() {
    use soroban_sdk::testutils::Events as _;
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let a = w.list(1, false);
    let b = w.list(2, false);
    o.deposit(&w.alice, &Ledger::Reward, &200);
    w.now(T + 120);
    for m in [&a, &b] {
        assert!(o.halt_scheduled(m));
        assert_eq!(o.try_request_resolution(m), Err(Ok(Error::NoFeed)));
        assert_eq!(o.resolution(m).state, State::L2Pending);
        o.open_after_deadline(m);
        o.propose_permissionless(m, &w.bob, &2, &uri(e), &id(e, 90));
    }
    w.now(T + 300);
    assert_eq!(o.finalize_market(&a), FinalizeStatus::Final);
    assert!(
        e.events()
            .all()
            .filter_by_contract(&w.oracle)
            .events()
            .len()
            >= 3
    );
    assert_eq!(
        o.try_finalize_market(&id(e, 3)),
        Err(Ok(Error::UnknownMarket))
    );
    assert_eq!(o.finalize_market(&b), FinalizeStatus::Final);
    assert_eq!(o.owed(&w.bob), 0);
    assert_eq!(w.balance(&w.bob), 10_000_002_000);
    assert_eq!(o.treasury().reward, 0);
    assert_eq!(o.treasury().total_committed, 0);
}

#[cfg(feature = "testnet")]
#[test]
fn testnet_faucet_is_capped_and_production_lock_disables_it() {
    let w = World::new();
    let o = w.o();
    let asset = StellarAssetClient::new(&w.e, &w.token);
    asset.set_admin(&w.oracle);
    w.e.set_auths(&[]);
    assert_eq!(
        o.try_faucet(&w.bob, &100_000_000_001),
        Err(Ok(Error::AboveFaucetCap))
    );
    o.faucet(&w.bob, &100_000_000_000);
    assert_eq!(w.balance(&w.bob), 1_010_000_000_000);
    w.e.mock_all_auths();
    let prod = o.create_trust_set(&w.trust());
    o.activate_trust_set(&prod);
    o.lock_production();
    assert_eq!(o.try_faucet(&w.bob, &1), Err(Ok(Error::SimModeOff)));
}

#[test]
fn long_claim_has_a_bounded_event_and_retrievable_preimage() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let mut g = globals();
    g.max_claim_bytes = 32_768;
    o.set_globals(&g);
    let mut l = w.listing(1, true);
    l.rules = bytes(e, &[b'x'; 32_768]);
    assert_eq!(
        o.try_create_market(&l, &w.engine_args()),
        Err(Ok(Error::BadVenueConfig))
    );
    l.rules = bytes(e, &[b'x'; 30_000]);
    o.create_market(&l, &w.engine_args());
    let mid = l.market_id;
    let check = |step: &str| {
        let r = e.cost_estimate().resources();
        println!(
            "{step} CPU {} memory {} written {} bytes / {} entries events {} bytes",
            r.instructions,
            r.mem_bytes,
            r.write_bytes,
            r.write_entries,
            r.contract_events_size_bytes
        );
        assert!(r.instructions <= 400_000_000 && r.mem_bytes <= 41_943_040);
        assert!(r.write_bytes <= 132_096 && r.write_entries <= 200);
        assert!(r.contract_events_size_bytes <= 16_384);
    };
    check("create_market");
    w.now(T + 900);
    o.request_resolution(&mid);
    check("request_resolution");
    w.submit(&w.report(&mid, 1));
    check("on_report");
    assert!(o.assert_proposal(&mid));
    check("assert_proposal");
    let aid = o.resolution(&mid).assertion_id.unwrap();
    let claim = w.v().claim_of(&aid);
    assert!(claim.len() > 30_000 && claim.len() <= 32_768);
    assert_eq!(
        w.v().status_of(&aid).claim_hash,
        e.crypto().keccak256(&claim).to_bytes()
    );
    w.now(T + 1080);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
    check("finalize_market");
}

#[test]
fn persistent_listing_and_resolution_renew_on_access() {
    use soroban_sdk::{
        symbol_short,
        testutils::{
            storage::{Instance, Persistent},
            Ledger as _,
        },
    };
    let w = World::new();
    let e = &w.e;
    let mid = w.list(1, false);
    let ttls = || {
        e.as_contract(&w.oracle, || {
            let p = e.storage().persistent();
            (
                p.get_ttl(&(symbol_short!("Market"), &mid)),
                p.get_ttl(&(soroban_sdk::Symbol::new(e, "Resolution"), &mid)),
                e.storage().instance().get_ttl(),
            )
        })
    };
    let initial = ttls();
    assert!(initial.0 > e.ledger().get().min_persistent_entry_ttl);
    assert_eq!(initial.2, initial.0);
    let later = e
        .ledger()
        .sequence()
        .checked_add(initial.0 / 2)
        .unwrap()
        .checked_add(1)
        .unwrap();
    e.ledger().set_sequence_number(later);
    assert!(ttls().0 < initial.0 / 2);
    w.o().market(&mid);
    w.o().resolution(&mid);
    assert_eq!(ttls(), initial);
}

#[test]
fn node_signatures_verify_for_all_three_soroban_domains() {
    use soroban_sdk::{xdr::ToXdr, Bytes, Vec};
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let vectors: serde_json::Value =
        serde_json::from_str(include_str!("vectors/signatures.json")).unwrap();
    let decode = |hex: &serde_json::Value| {
        let raw: std::vec::Vec<_> = hex
            .as_str()
            .unwrap()
            .as_bytes()
            .chunks_exact(2)
            .map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap(), 16).unwrap())
            .collect();
        Bytes::from_slice(e, &raw)
    };
    let signatures = |purpose: &str, encoded: Bytes| {
        let v = &vectors[purpose];
        assert_eq!(encoded, decode(&v["payload_xdr"]), "{purpose}");
        Vec::from_iter(
            e,
            v["signatures"]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| Signature {
                    signer: decode(&s["signer"]).try_into().unwrap(),
                    signature: decode(&s["signature"]).try_into().unwrap(),
                }),
        )
    };

    let a = w.list(1, true);
    let b = w.list(2, false);
    let c = w.list(3, false);
    let panel = w.panel(&b);
    o.set_category(&id(e, 6), &panel.gate_hash, &200, &150, &true);
    w.now(T);
    assert!(o.halt_scheduled(&b));
    assert!(o.halt_scheduled(&c));
    w.now(T + 900);
    assert!(o.request_resolution(&a));
    assert!(o.open_after_deadline(&c));

    e.set_auths(&[]);
    let report = w.report(&a, 1);
    w.try_report(&report, &signatures("report", (&report).to_xdr(e)))
        .unwrap()
        .unwrap();
    let sig = signatures("panel", (&panel).to_xdr(e))
        .get(0)
        .unwrap()
        .signature;
    assert_eq!(
        o.submit_panel_result(&panel, &uri(e), &sig),
        State::Proposed
    );
    let review = w.review(&c, 2);
    o.submit_reviewed_proposal(
        &review,
        &uri(e),
        &signatures("reviewed", (&review).to_xdr(e)),
    );
    for m in [&a, &b, &c] {
        assert_eq!(o.resolution(m).state, State::Proposed);
        assert_eq!(w.engine().result(m), None);
    }
}

#[test]
fn engine_and_spot_routes_keep_their_own_halt_and_settlement_target() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let leveraged = w.list(1, true);
    let spot_id = e.register(MarketMock, (&w.oracle,));
    let spot = MarketMockClient::new(e, &spot_id);
    spot.use_spot();
    o.set_factory(&spot_id);
    let cash = w.list(2, true);
    let void = w.list(3, false);
    o.set_factory(&w.market);
    assert_eq!(o.market(&cash).engine, spot_id);
    assert_eq!(o.market(&leveraged).engine, w.market);
    assert_eq!(
        o.try_request_early_check(&cash),
        Err(Ok(Error::EngineCallFailed))
    );
    e.set_auths(&[]);
    w.now(T + 900);
    for (mid, outcome, oi, bond) in [(&leveraged, 1, 12_346, BOND), (&cash, 2, 0, 1_000_000)] {
        assert!(o.request_resolution(mid));
        assert_eq!(o.resolution(mid).oi_halt_lots, oi);
        w.submit(&w.report(mid, outcome));
        assert!(o.assert_proposal(mid));
        assert_eq!(o.resolution(mid).bond, bond);
    }
    assert!(o.halt_scheduled(&void));
    w.now(T + 1080);
    assert_eq!(o.finalize_market(&leveraged), FinalizeStatus::Final);
    assert_eq!(o.finalize_market(&cash), FinalizeStatus::Final);
    w.now(T + u64::from(VOID));
    assert!(o.void_market(&void));
    assert_eq!(w.engine().result(&leveraged), Some(1));
    assert_eq!(spot.result(&cash), Some(0));
    assert_eq!(spot.result(&void), Some(2));
    assert_eq!(w.engine().result(&cash), None);
    assert_eq!(spot.result(&leveraged), None);
}

#[test]
fn six_signer_threshold_fits_a_single_review_and_report() {
    use ed25519_dalek::SigningKey;
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let mut keys = [21, 22, 23, 24, 25, 26].map(|n| SigningKey::from_bytes(&[n; 32]));
    keys.sort_by_key(|k| k.verifying_key().to_bytes());
    let mut t = w.trust();
    t.reporters = soroban_sdk::Vec::from_iter(e, keys.iter().map(|k| public(e, k)));
    t.committee = t.reporters.clone();
    t.report_threshold = 6;
    t.threshold = 6;
    let set_id = w.cre_set(t);
    o.activate_trust_set(&set_id);
    let a = w.list(4, true);
    let b = w.list(5, false);
    e.set_auths(&[]);
    w.now(T + 900);
    o.request_resolution(&a);
    o.halt_scheduled(&b);
    assert!(o.open_after_deadline(&b));

    let mut r = w.report(&a, 1);
    r.trust_set_id = set_id;
    let report = |ks| w.try_report(&r, &sign(e, &w.oracle, "report", &r, ks));
    assert_eq!(report(&keys[..5]), Err(Ok(Error::NotEnoughSignatures)));
    assert_eq!(report(&keys), Ok(Ok(())));
    let mut p = w.review(&b, 2);
    p.trust_set_id = set_id;
    let review =
        |ks| o.try_submit_reviewed_proposal(&p, &uri(e), &sign(e, &w.oracle, "reviewed", &p, ks));
    assert_eq!(review(&keys[..5]), Err(Ok(Error::NotEnoughSignatures)));
    assert_eq!(review(&keys), Ok(Ok(())));
    for mid in [&a, &b] {
        assert_eq!(o.resolution(mid).state, State::Proposed);
    }
}

#[cfg(not(feature = "testnet"))]
#[test]
fn default_contract_has_no_callable_faucet() {
    use soroban_sdk::{symbol_short, Error as HostError, IntoVal};
    let w = World::new();
    let before = w.balance(&w.alice);
    let r = w.e.try_invoke_contract::<(), HostError>(
        &w.oracle,
        &symbol_short!("faucet"),
        (&w.alice, 1u64).into_val(&w.e),
    );
    assert!(r.is_err());
    assert_eq!(w.balance(&w.alice), before);
}

#[soroban_sdk::contract]
struct FiveDecimals;
#[soroban_sdk::contractimpl]
impl FiveDecimals {
    pub fn decimals(_env: soroban_sdk::Env) -> u32 {
        5
    }
}

#[test]
fn constructors_reject_sim_on_another_network_and_tokens_below_six_decimals() {
    use soroban_sdk::{testutils::Ledger as _, Env};
    let e = Env::default();
    e.ledger().set_network_id([0x42; 32]);
    let key = Address::generate(&e);
    let token = e.register(FiveDecimals, ());
    let stub = e.register(MarketMock, (&key,));
    e.as_contract(&stub, || {
        let construct = |sim| {
            Oracle::__constructor(
                e.clone(),
                key.clone(),
                key.clone(),
                token.clone(),
                key.clone(),
                sim,
            )
        };
        assert_eq!(construct(true), Err(Error::SimModeOff));
        assert_eq!(construct(false), Err(Error::BadDecimals));
        assert_eq!(
            eros_venue::Venue::__constructor(e.clone(), key.clone(), token.clone(), 1, 5000),
            Err(eros_venue::Error::BadDecimals)
        );
    });
}
