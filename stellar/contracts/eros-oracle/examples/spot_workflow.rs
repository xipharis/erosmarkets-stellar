//! Local end-to-end spot journey with the optimized oracle, venue and native WASMs.
#[path = "support/sets.rs"]
mod sets;
#[allow(dead_code)]
#[path = "../tests/support/mod.rs"]
mod support;
use eros_interfaces::ResolvableMarketClient;
use eros_oracle::FinalizeStatus;
use soroban_sdk::{contractclient, contracttype, Address, Env};
use support::{Id, World, T, VOID};

#[contracttype]
#[derive(Clone)]
struct SpotOrder {
    yes: bool,
    is_buy: bool,
    kind: u32,
    tick: u32,
    size: u64,
    max_fills: u32,
    expiry_ledger: u32,
}

#[allow(dead_code)]
#[contractclient(name = "Exchange")]
trait SpotCalls {
    fn deposit(env: Env, owner: Address, market_id: Id, atoms: u128);
    fn split_sets(env: Env, owner: Address, market_id: Id, atoms: u128);
    fn transfer_shares(
        env: Env,
        owner: Address,
        receiver: Address,
        market_id: Id,
        yes: bool,
        atoms: u128,
    );
    fn place_order(env: Env, owner: Address, market_id: Id, order: SpotOrder) -> u32;
    fn claim(env: Env, market_id: Id, owner: Address) -> u128;
}

// CP08 with book balances held by the same contract that the oracle resolves.
fn trade(w: &World, markets: [&Id; 3]) {
    let n = Exchange::new(&w.e, &w.market);
    let order = |is_buy, kind, tick, size| SpotOrder {
        yes: true,
        is_buy,
        kind,
        tick,
        size,
        max_fills: 8,
        expiry_ledger: 0,
    };
    for mid in markets {
        n.deposit(&w.alice, mid, &3_000_000);
        n.deposit(&w.bob, mid, &1_000_000);
        n.split_sets(&w.alice, mid, &2_000_000);
        assert_ne!(n.place_order(&w.alice, mid, &order(true, 2, 520, 500)), 0);
        assert_ne!(n.place_order(&w.alice, mid, &order(false, 2, 540, 1500)), 0);
        assert_eq!(n.place_order(&w.bob, mid, &order(true, 1, 570, 1000)), 0);
        n.transfer_shares(&w.alice, &w.bob, mid, &false, &1);
    }
    assert_eq!(w.balance(&w.market), 120_000_000);
}

fn claim(w: &World, [yes, no, void]: [&Id; 3]) {
    let n = Exchange::new(&w.e, &w.market);
    w.e.set_auths(&[]);
    for (mid, maker, taker) in [
        (yes, 2_540_000u128, 1_460_000u128),
        (no, 3_539_999, 460_001),
        (void, 3_039_999, 960_000),
    ] {
        for (who, atoms) in [(&w.alice, maker), (&w.bob, taker)] {
            let before = w.balance(who);
            assert_eq!(n.claim(mid, who), atoms);
            assert_eq!(
                w.balance(who).checked_sub(before),
                i128::try_from(atoms).unwrap().checked_mul(10)
            );
            assert!(n.try_claim(mid, who).is_err());
        }
    }
    // Two odd half-atoms rounded down independently on INVALID.
    assert_eq!(w.balance(&w.market), 10);
    println!("Confirmed one spot contract, three matches, six cash claims and one atom of INVALID rounding residue");
}

fn main() {
    println!("DUMMY spot markets in a local Soroban test host");
    std::env::var_os("EROS_TEST_WASM").expect("EROS_TEST_WASM directory required");
    run(trade, claim);
    run(
        |w, m| sets::issue(w, &w.market, m),
        |w, m| sets::redeem(w, &w.market, m),
    );
}

fn run(open: impl Fn(&World, [&Id; 3]), close: impl Fn(&World, [&Id; 3])) {
    let w = World::with_market(sets::register);
    let o = w.o();
    let market = ResolvableMarketClient::new(&w.e, &w.market);
    let yes = sets::list_dummy(&w, 1, true);
    let no = sets::list_dummy(&w, 2, true);
    let void = sets::list_dummy(&w, 3, false);
    let markets = [&yes, &no, &void];
    assert!(!market.monitor_restricted(&yes));
    assert!(o.try_request_early_check(&yes).is_err());
    open(&w, markets);
    w.e.set_auths(&[]);
    assert!(market.try_halt(&yes).is_err());
    assert!(market.try_settle(&yes, &1).is_err());
    w.now(T + 900);
    for (mid, outcome) in [(&yes, 1), (&no, 2)] {
        assert!(o.request_resolution(mid));
        let r = o.resolution(mid);
        assert_eq!((r.halted_at, r.oi_halt_lots), (T, 0));
        w.submit(&w.report(mid, outcome));
        assert!(o.assert_proposal(mid));
        assert_eq!(o.resolution(mid).bond, 1_000_000);
        assert_eq!(o.finalize_market(mid), FinalizeStatus::NotReady);
    }
    assert!(o.halt_scheduled(&void));
    w.now(T + 1080);
    for mid in [&yes, &no] {
        assert_eq!(o.finalize_market(mid), FinalizeStatus::Final);
    }
    w.now(T + u64::from(VOID));
    assert!(o.void_market(&void));
    assert_eq!(o.treasury().total_committed, 0);
    assert_eq!(o.treasury().assertion, 100_000_000);
    close(&w, markets);
}
