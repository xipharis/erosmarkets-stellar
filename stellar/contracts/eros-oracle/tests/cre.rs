//! DUMMY testnet-format CRE report, with independent Eros report signatures.
#[allow(dead_code)]
#[path = "../examples/support/sets.rs"]
mod sets;
#[allow(dead_code)]
mod support;
use eros_oracle::*;
use soroban_sdk::{
    contractclient,
    testutils::{Address as _, Ledger as _},
    vec,
    xdr::ToXdr,
    Address, Bytes, Env, Val, Vec,
};
use support::*;

// Local simulation bytes exported in workflows/resolution/metadata.ts.
fn sim_suffix(e: &Env) -> soroban_sdk::BytesN<32> {
    soroban_sdk::BytesN::from_array(e, b"eros-dummyEROS-TESTNET-DUMMY01\x00\x01")
}

fn list(w: &World) -> (Id, u32) {
    let o = w.o();
    let mut t = w.trust();
    let suffix = sim_suffix(&w.e);
    assert!(o.try_create_cre_trust_set(&t, &suffix).is_err());
    t.production = false;
    for blank in [0..10, 10..30] {
        let mut invalid = suffix.clone();
        for i in blank {
            invalid.set(i, 0);
        }
        assert_eq!(
            o.try_create_cre_trust_set(&t, &invalid),
            Err(Ok(Error::BadTrustSet))
        );
    }
    let set = o.create_cre_trust_set(&t, &suffix);
    o.activate_trust_set(&set);
    let mut l = w.listing(1, true);
    l.question = bytes(&w.e, b"DUMMY local CRE check above two?");
    l.venue.min_bond = 2_224_000;
    o.create_market(&l, &w.engine_args());
    (l.market_id, set)
}

fn request(w: &World, mid: &Id, set: u32) -> Report {
    w.now(T + 900);
    w.o().request_resolution(mid);
    let mut r = w.report(mid, 1);
    r.trust_set_id = set;
    r
}

fn pending(w: &World) -> Report {
    let (mid, set) = list(w);
    request(w, &mid, set)
}

fn payload(w: &World, r: &Report, signatures: Vec<Signature>) -> Bytes {
    (1u32, w.e.ledger().network_id(), &w.oracle, r, signatures).to_xdr(&w.e)
}

#[test]
fn only_versioned_network_and_receiver_bound_sim_reports_are_accepted() {
    let w = World::new();
    let (e, o) = (&w.e, w.o());
    let r = pending(&w);
    let f = Address::from_str(e, CRE_TESTNET);
    let meta = metadata(&w, &r);
    let sigs = w.report_sigs(&r);
    let net = e.ledger().network_id();
    assert_eq!(
        o.try_lock_production(),
        Err(Ok(Error::ProductionSetRequired))
    );
    for msg in [
        (&r, &sigs).to_xdr(e),
        (0u32, &net, &w.oracle, &r, &sigs).to_xdr(e),
        (1u32, id(e, 0), &w.oracle, &r, &sigs).to_xdr(e),
        (1u32, &net, &w.market, &r, &sigs).to_xdr(e),
        Bytes::from_slice(e, &[0; 8193]),
        payload(&w, &r, sign(e, &w.oracle, "report", &r, &w.keys[..2])),
    ] {
        assert!(o.try_on_report(&f, &meta, &msg).is_err());
    }
    let msg = payload(&w, &r, sigs);
    for pos in [0u32, 31, 32, 41, 42, 61, 62, 63] {
        let mut changed = meta.clone();
        changed.set(pos, 99);
        assert_eq!(
            o.try_on_report(&f, &changed, &msg),
            Err(Ok(Error::WrongWorkflow))
        );
    }
    assert_eq!(o.resolution(&r.market_id).state, State::L1Pending);
    let production = o.create_trust_set(&w.trust());
    o.activate_trust_set(&production);
    o.lock_production();
    assert_eq!(o.try_on_report(&f, &meta, &msg), Err(Ok(Error::SimModeOff)));
    assert_eq!(w.engine().result(&r.market_id), None);
}

#[test]
fn non_cre_sets_have_no_direct_l1_transport() {
    let w = World::new();
    let o = w.o();
    let prod = o.create_trust_set(&w.trust());
    o.activate_trust_set(&prod);
    let mid = w.list(7, true);
    let r = request(&w, &mid, prod);
    let sigs = w.report_sigs(&r);
    assert!(o.try_submit_signed_report(&r, &sigs, &None).is_err());
    assert!(o
        .try_on_report(
            &Address::from_str(&w.e, CRE_TESTNET),
            &metadata(&w, &r),
            &payload(&w, &r, sigs)
        )
        .is_err());
    assert_eq!(o.resolution(&mid).state, State::L1Pending);
}

fn metadata(w: &World, r: &Report) -> Bytes {
    let mut data = r.workflow_id.to_bytes();
    data.append(&sim_suffix(&w.e).to_bytes());
    data
}

#[test]
fn cre_sets_require_both_the_forwarder_and_signed_payload() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let r = pending(&w);
    let f = Address::from_str(e, CRE_TESTNET);
    let sigs = w.report_sigs(&r);
    let data = metadata(&w, &r);
    let msg = payload(&w, &r, sigs.clone());
    assert!(o.try_submit_signed_report(&r, &sigs, &None).is_err());
    assert!(o.try_on_report(&Address::generate(e), &data, &msg).is_err());
    assert!(o.try_on_report(&f, &data.slice(1..), &msg).is_err());
    let mut wrong = data.clone();
    wrong.set(63, 19);
    assert!(o.try_on_report(&f, &wrong, &msg).is_err());
    wrong = data.clone();
    wrong.set(0, 11);
    assert!(o.try_on_report(&f, &wrong, &msg).is_err());
    assert!(o.try_on_report(&f, &data, &Bytes::new(e)).is_err());
    let none = Vec::<Signature>::new(e);
    assert_eq!(
        o.try_on_report(&f, &data, &payload(&w, &r, none)),
        Err(Ok(Error::NotEnoughSignatures))
    );
    let net = e.ledger().network_id();
    e.ledger().set_network_id([0; 32]);
    assert!(o.try_on_report(&f, &data, &msg).is_err());
    e.ledger().set_network_id(net.to_array());
    e.set_auths(&[]);
    assert!(o.try_on_report(&f, &data, &msg).is_err());
    assert_eq!(o.resolution(&r.market_id).state, State::L1Pending);
    e.mock_all_auths();
    o.on_report(&f, &data, &msg);
    assert_eq!(o.resolution(&r.market_id).state, State::Proposed);
    assert!(o.try_on_report(&f, &data, &msg).is_err());
    assert_eq!(w.engine().result(&r.market_id), None);
}

#[allow(dead_code)]
#[contractclient(name = "ForwarderClient")]
trait Forwarder {
    fn report(
        e: Env,
        transmitter: Address,
        receiver: Address,
        raw_report: Bytes,
        report_context: Bytes,
        signatures: Vec<Val>,
    );
}

#[test]
#[ignore = "requires CRE_TEST_WASM and optimized EROS_TEST_WASM"]
fn testnet_forwarder_delivers_only_a_proposal() {
    let w = World::new();
    let e = &w.e;
    let o = w.o();
    let r = pending(&w);
    deliver(&w, &r);
    let mid = &r.market_id;
    assert_eq!(w.engine().result(mid), None);
    e.set_auths(&[]);
    assert!(o.assert_proposal(mid));
    assert_eq!(o.finalize_market(mid), FinalizeStatus::NotReady);
    w.now(T + 1080);
    assert_eq!(o.finalize_market(mid), FinalizeStatus::Final);
    assert_eq!(w.engine().result(mid), Some(1));
}

fn deliver(w: &World, r: &Report) {
    let e = &w.e;
    let o = w.o();
    let code = std::fs::read(std::env::var("CRE_TEST_WASM").unwrap()).unwrap();
    let f = Address::from_str(e, CRE_TESTNET);
    e.register_at(&f, code.as_slice(), ());
    let mut raw = Bytes::from_array(e, &[1; 45]);
    raw.append(&metadata(w, r));
    raw.append(&payload(w, r, w.report_sigs(r)));
    if std::env::var_os("CRE_WORKFLOW_CHECK").is_some() {
        // Independently encode and sign with the actual workflow helpers.
        // Only public dummy test seeds are used, never a wallet.
        let mut address = [0u8; 56];
        w.oracle.to_string().copy_into_slice(&mut address);
        let hex = |bytes: &[u8]| {
            bytes
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<std::string::String>()
        };
        let out = std::process::Command::new("bun")
            .current_dir(concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../workflows/resolution"
            ))
            .args([
                "vector.ts",
                std::str::from_utf8(&address).unwrap(),
                &hex(&r.spec_hash.to_array()),
                &r.trust_set_id.to_string(),
            ])
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            std::string::String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(
            std::str::from_utf8(&out.stdout).unwrap().trim(),
            hex(&raw.slice(45..).to_alloc_vec())
        );
    }
    let ctx = Bytes::from_array(e, &[0; 96]);
    let fw = ForwarderClient::new(e, &f);
    // Only the synthetic transmitter authorizes. Forwarder auth must come
    // from the actual cross-contract call, never mock_all_auths.
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let sigs: Vec<Val> = vec![e];
    // The mock itself can return success on receiver rejection. A failed
    // delivery must leave the request pending and allow an authorized retry.
    let mut invalid = raw.slice(..109);
    invalid.append(&payload(w, r, Vec::new(e)));
    e.mock_all_auths();
    fw.report(&w.alice, &w.oracle, &invalid, &ctx, &sigs);
    assert_eq!(o.resolution(&r.market_id).state, State::L1Pending);
    e.mock_auths(&[MockAuth {
        address: &w.alice,
        invoke: &MockAuthInvoke {
            contract: &f,
            fn_name: "report",
            args: (&w.alice, &w.oracle, &raw, &ctx, &sigs).into_val(e),
            sub_invokes: &[],
        },
    }]);
    fw.report(&w.alice, &w.oracle, &raw, &ctx, &sigs);
    let mid = &r.market_id;
    assert_eq!(o.resolution(mid).state, State::Proposed);
    e.mock_all_auths();
    assert!(fw
        .try_report(&w.alice, &w.oracle, &raw, &ctx, &sigs)
        .is_err());
}

fn add_window(w: &World, liveness: u64) -> Address {
    // SDK debug snapshots of nested calls use a separate shadow budget.
    // The transaction budget below remains at the actual testnet limits.
    let e = &w.e;
    let v = eros_venue::VenueClient::new(e, &w.venue);
    let code = std::fs::read(std::env::var("THOLOS_TEST_WASM").unwrap()).unwrap();
    let hash = e.deployer().upload_contract_wasm(code.as_slice());
    let route = |secs| {
        v.add_tholos_route(
            &hash,
            &secs,
            &2_224_000,
            &vec![
                e,
                Address::generate(e),
                Address::generate(e),
                Address::generate(e),
            ],
            &300,
        )
    };
    let mut selected = None;
    for secs in [60, 90, 180] {
        let t = route(secs);
        if secs == liveness {
            selected = Some(t);
        }
    }
    e.cost_estimate()
        .budget()
        .reset_limits(400_000_000, 41_943_040);
    e.host()
        .set_shadow_budget_limits(2_000_000_000, 512 * 1024 * 1024)
        .unwrap();
    selected.unwrap()
}

#[test]
#[ignore = "requires CRE_TEST_WASM, THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn cre_to_tholos_to_real_spot_and_redemption() {
    use eros_interfaces::OutcomeSourceClient;
    let w = World::with_market(sets::register);
    let e = &w.e;
    let o = w.o();
    let v = eros_venue::VenueClient::new(e, &w.venue);
    let instance = add_window(&w, 180);
    let (mid, set) = list(&w);
    let native = sets::Sets::new(e, &w.market);
    native.create_outcome_vault(&mid, &o.market(&mid).rules_hash, &T, &1_000_000);
    native.bind_market(&mid);
    let before = w.balance(&w.alice);
    native.split(&mid, &w.alice, &w.alice, &1_000_000);
    let r = request(&w, &mid, set);
    deliver(&w, &r);
    let spot = OutcomeSourceClient::new(e, &w.market);
    e.set_auths(&[]);
    assert!(o.assert_proposal(&mid));
    assert_eq!(
        v.tholos_case(&o.resolution(&mid).assertion_id.unwrap())
            .unwrap()
            .0,
        instance
    );
    assert_eq!(spot.outcome_state(&mid).final_outcome, 0);
    w.now(T + 1079);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::NotReady);
    w.now(T + 1080);
    e.cost_estimate()
        .budget()
        .reset_limits(400_000_000, 41_943_040);
    e.host()
        .set_shadow_budget_limits(2_000_000_000, 512 * 1024 * 1024)
        .unwrap();
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
    let costs = e.cost_estimate().resources();
    assert!(costs.instructions <= 400_000_000 && costs.mem_bytes <= 41_943_040);
    println!("Tholos + native finalize {costs:?}");
    assert!((1..=132_096).contains(&costs.write_bytes));
    assert!((1..=16384).contains(&costs.contract_events_size_bytes));
    assert_eq!(spot.outcome_state(&mid).final_outcome, 2);
    assert_eq!(w.balance(&w.venue), 0);
    assert_eq!(o.treasury().total_outstanding, 0);
    native.sync_resolution(&mid);
    e.mock_all_auths();
    assert_eq!(
        native.redeem(&mid, &w.alice, &w.alice, &1_000_000, &1_000_000),
        1_000_000
    );
    assert_eq!(w.balance(&w.market), 0);
    assert_eq!(w.balance(&w.alice), before);
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn timed_out_cre_uses_signed_panel_then_automatic_window() {
    use eros_interfaces::OutcomeSourceClient;
    let w = World::with_market(sets::register);
    let e = &w.e;
    let o = w.o();
    let v = eros_venue::VenueClient::new(e, &w.venue);
    let upstream = add_window(&w, 90);
    let (mid, set) = list(&w);
    let mut panel = w.panel(&mid);
    panel.trust_set_id = set;
    panel.labels = vec![e, 2, 2, 2];
    o.set_category(&id(e, 6), &panel.gate_hash, &200, &150, &true);
    let late = request(&w, &mid, set);
    w.now(T + 21_599);
    assert!(!o.escalate_to_l2(&mid));
    w.now(T + 21_600);
    assert!(o.escalate_to_l2(&mid));
    let f = Address::from_str(e, CRE_TESTNET);
    let payload = payload(&w, &late, w.report_sigs(&late));
    assert_eq!(
        o.try_on_report(&f, &metadata(&w, &late), &payload),
        Err(Ok(Error::WrongState))
    );
    o.watchdog_heartbeat(&w.watchdog);
    e.set_auths(&[]);
    assert_eq!(
        o.submit_panel_result(&panel, &uri(e), &w.panel_sig(&panel)),
        State::Proposed
    );
    assert_eq!(o.resolution(&mid).path, Path::L2Auto);
    assert!(o.assert_proposal(&mid));
    let aid = o.resolution(&mid).assertion_id.unwrap();
    assert_eq!(v.tholos_case(&aid).unwrap().0, upstream);
    assert_eq!(v.status_of(&aid).expires_at, T + 21_690);
    w.now(T + 21_689);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::NotReady);
    w.now(T + 21_690);
    assert_eq!(o.finalize_market(&mid), FinalizeStatus::Final);
    assert_eq!(
        OutcomeSourceClient::new(e, &w.market)
            .outcome_state(&mid)
            .final_outcome,
        1
    );
    assert_eq!(w.balance(&w.venue), 0);
    assert_eq!(o.treasury().total_outstanding, 0);
}

// Exercise the deployment wrapper and the perpetual engine together. These
// parameters model the large, labelled scratch fixture in clients/ops.
#[allow(dead_code)]
#[contractclient(name = "RehearsalClient")]
trait Rehearsal {
    fn set_modules(env: Env, modules: Vec<Address>);
    fn activate_market(env: Env, market_id: Id);
    fn resolve(env: Env, resolver: Address, id: u64, agrees_with_asserter: bool) -> Option<bool>;
}

#[test]
#[ignore = "requires EROS_TEST_WASM (including engine), CRE_TEST_WASM and THOLOS_TEST_WASM"]
fn dummy_perp_fixed_windows_and_unsorted_resolvers() {
    use eros_interfaces::OutcomeSourceClient;
    use eros_venue::VenueClient;
    const FIXED: u64 = 55_600_000; // 500,000 lots × 1,000 atoms × 1,112 / 10,000
    let dir = std::path::PathBuf::from(std::env::var_os("EROS_TEST_WASM").unwrap());
    let wasm = |file: &str| std::fs::read(dir.join(format!("eros_{file}.wasm"))).unwrap();
    let w = World::with_market(|e, oracle, token| {
        let gov = OracleClient::new(e, oracle).config().governance;
        let vault = e.register(
            wasm("vault").as_slice(),
            (
                &gov,
                token,
                Address::generate(e),
                oracle,
                oracle,
                Address::generate(e),
                0u32,
            ),
        );
        let engine = e.register(wasm("engine").as_slice(), (&vault,));
        let account = e.register(wasm("account").as_slice(), (&vault,));
        RehearsalClient::new(e, &vault).set_modules(&vec![e, engine.clone(), account]);
        engine
    });
    let e = &w.e;
    let o = w.o();
    let code = std::fs::read(std::env::var("THOLOS_TEST_WASM").unwrap()).unwrap();
    let hash = e.deployer().upload_contract_wasm(code.as_slice());
    let mut members = [
        Address::generate(e),
        Address::generate(e),
        Address::generate(e),
    ];
    members.sort();
    let [a, b, c] = members;
    let voters = vec![e, c.clone(), a.clone(), b.clone()];
    let register = |minimum: u64| {
        let venue = e.register(
            wasm("venue").as_slice(),
            (Address::generate(e), &w.token, minimum, 5000u32),
        );
        let v = VenueClient::new(e, &venue);
        assert!(v
            .try_add_tholos_window(&hash, &60, &vec![e, a.clone(), b.clone()])
            .is_err());
        assert!(v
            .try_add_tholos_window(&hash, &60, &vec![e, b.clone(), a.clone(), b.clone()])
            .is_err());
        for secs in [60, 90, 180] {
            let upstream = v.add_tholos_window(&hash, &secs, &voters);
            assert_eq!(v.bond_terms(&secs), (minimum, Some(upstream)));
        }
        let mut t = w.trust();
        t.production = false;
        t.venue = venue.clone();
        let set = o.create_cre_trust_set(&t, &sim_suffix(e));
        o.activate_trust_set(&set);
        (venue, set)
    };
    let mut listing = w.listing(1, true);
    listing.question = bytes(e, b"DUMMY testnet rehearsal above two?");
    listing.oi_cap_lots = 500_000;
    listing.venue.min_bond = 2_000_000;
    let mid = &listing.market_id;
    register(2_000_000);
    assert_eq!(
        o.try_create_market(&listing, &w.engine_args()),
        Err(Ok(Error::BadVenueConfig))
    );
    assert_eq!(o.treasury().total_committed, 0);

    let (venue, set) = register(FIXED);
    let v = VenueClient::new(e, &venue);
    e.cost_estimate()
        .budget()
        .reset_limits(400_000_000, 41_943_040);
    e.host()
        .set_shadow_budget_limits(2_000_000_000, 512 * 1024 * 1024)
        .unwrap();
    listing.venue.min_bond = FIXED;
    o.set_limits(&166_800_000, &3);
    o.deposit(&w.alice, &Ledger::Watchdog, &156_800_000);
    w.now(T - 86_400);
    let mut early = listing.clone();
    early.tau = T - 1;
    early.window_end = T - 1;
    assert!(o.try_create_market(&early, &w.engine_args()).is_err());
    assert_eq!(o.treasury().total_committed, 0);
    o.create_market(&listing, &w.engine_args());
    assert_eq!(o.treasury().total_committed, FIXED);
    RehearsalClient::new(e, &w.market).activate_market(mid);
    let r = request(&w, mid, set);
    deliver(&w, &r);
    o.watchdog_heartbeat(&w.watchdog);
    e.set_auths(&[]);
    assert!(o.assert_proposal(mid));
    let state = o.resolution(mid);
    assert_eq!(state.bond, FIXED);
    let aid = state.assertion_id.unwrap();
    let (up, n) = v.tholos_case(&aid).unwrap();
    assert_eq!(Some(up.clone()), v.tholos_for(&60));
    assert_eq!(v.status_of(&aid).expires_at, T + 960);
    assert_eq!(w.balance(&venue), 556_000_000);
    e.mock_all_auths();
    o.dispute_via_venue(mid);
    assert_eq!(w.balance(&venue), 1_112_000_000);
    let votes = RehearsalClient::new(e, &up);
    assert_eq!(votes.resolve(&b, &n, &true), None);
    assert_eq!(o.finalize_market(mid), FinalizeStatus::Disputed);
    assert_eq!(votes.resolve(&c, &n, &true), Some(true));
    e.set_auths(&[]);
    assert_eq!(o.finalize_market(mid), FinalizeStatus::Final);
    assert_eq!(
        OutcomeSourceClient::new(e, &w.market)
            .outcome_state(mid)
            .final_outcome,
        2
    );
    assert!(o.close_dispute(mid, &aid));
    assert_eq!(w.balance(&venue), 0);
    assert_eq!(o.treasury().total_outstanding, 0);
}
