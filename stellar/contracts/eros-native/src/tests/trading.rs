//! The one-contract spot path needs no wrapped token instances, separate
//! market contracts or off-chain settlement. CP08 amounts are six-decimal.
use super::*;

pub(super) fn order(yes: bool, is_buy: bool, kind: u32, tick: u32, size: u64) -> SpotOrder {
    SpotOrder {
        yes,
        is_buy,
        kind,
        tick,
        size,
        max_fills: 8,
        expiry_ledger: 0,
    }
}

pub(super) fn setup(w: &World) {
    w.market().create_market(&w.listing, &w.listing_hash());
    StellarAssetClient::new(&w.e, &w.token).mint(&w.other, &100_000_000);
    let n = w.native();
    n.deposit(&w.owner, &w.mid, &3_000_000);
    n.deposit(&w.other, &w.mid, &1_000_000);
    n.split_sets(&w.owner, &w.mid, &2_000_000);
    n.split_sets(&w.owner, &w.mid, &1);
    n.merge_sets(&w.owner, &w.mid, &1);
}

// Recompute every liability from accounts, independently of the stored totals.
// Before resolution a complete set is backed by exactly one collateral atom.
pub(super) fn conserved(w: &World, users: &[&Address], ids: &[&Id], initial: i128) {
    let n = w.native();
    let mut custody = 0u128;
    for mid in ids {
        let t = n.totals(mid);
        let (mut cash, mut yes, mut no) = (0u128, 0u128, 0u128);
        for user in users {
            let a = n.account(mid, user);
            for x in [a.cash_atoms, a.yes.bid_atoms, a.no.bid_atoms] {
                cash = cash.checked_add(x).unwrap();
            }
            yes = yes
                .checked_add(a.yes.free_atoms)
                .unwrap()
                .checked_add(a.yes.ask_atoms)
                .unwrap();
            no = no
                .checked_add(a.no.free_atoms)
                .unwrap()
                .checked_add(a.no.ask_atoms)
                .unwrap();
        }
        assert_eq!((cash, yes, no), (t.cash_atoms, t.yes_atoms, t.no_atoms));
        match n.spot(mid).final_outcome {
            0 => assert_eq!((yes, no), (t.backing_atoms, t.backing_atoms)),
            1 => assert_eq!(t.backing_atoms, no),
            2 => assert_eq!(t.backing_atoms, yes),
            3 => assert!(t.backing_atoms >= yes.checked_add(no).unwrap() / 2),
            _ => panic!(),
        }
        custody = custody
            .checked_add(cash)
            .unwrap()
            .checked_add(t.backing_atoms)
            .unwrap();
    }
    assert_eq!(
        w.cash(&w.root),
        i128::try_from(custody).unwrap().checked_mul(10).unwrap()
    );
    assert_eq!(
        users
            .iter()
            .fold(w.cash(&w.root), |v, a| v.checked_add(w.cash(a)).unwrap()),
        initial
    );
}

#[test]
fn malformed_orders_never_match_or_reserve_funds() {
    let w = World::new();
    setup(&w);
    w.e.ledger().set_sequence_number(20);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let ask = n.place_order(a, mid, &order(true, false, 0, 500, 3));
    let maker = n.account(mid, a);
    let taker = n.account(mid, b);
    let buy = order(true, true, 0, 500, 3);
    let mut expired = buy.clone();
    expired.expiry_ledger = 19;
    let mut too_many = buy.clone();
    too_many.max_fills = 256;
    for (bad, error) in [
        (order(true, true, 3, 500, 3), Error::BadOrderKind),
        (order(true, true, 0, 500, 0), Error::BadSize),
        (order(true, true, 0, 0, 3), Error::BadTick),
        (order(true, true, 0, 1000, 3), Error::BadTick),
        (order(true, true, 0, 65_536, 3), Error::BadTick),
        (too_many, Error::BadMaxFills),
        (expired, Error::BadExpiry),
    ] {
        assert_eq!(n.try_place_order(b, mid, &bad), Err(Ok(error)));
        assert_eq!(n.account(mid, a), maker);
        assert_eq!(n.account(mid, b), taker);
        assert_eq!(n.order(mid, &true, &ask).unwrap().size, 3);
    }
    for tick in [0, 1000, 65_536] {
        assert!(matches!(
            n.try_level_orders(mid, &true, &false, &tick, &0),
            Err(Ok(Error::BadTick))
        ));
    }
    let mut valid = buy;
    valid.expiry_ledger = 20;
    n.place_order(b, mid, &valid);
    assert!(n.order(mid, &true, &ask).is_none());
    assert_eq!(n.account(mid, b).yes.free_atoms, 3_000);
    conserved(&w, &[a, b], &[mid], 200_000_000);
}

#[test]
fn invalid_share_transfers_and_late_merges_leave_backing_for_claims() {
    let w = World::new();
    setup(&w);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let before = n.account(mid, a);
    for receiver in [a, &w.root] {
        assert_eq!(
            n.try_transfer_shares(a, receiver, mid, &true, &1),
            Err(Ok(Error::BadRecipient))
        );
    }
    assert_eq!(n.totals(mid).traders, 2);
    n.place_order(a, mid, &order(true, false, 0, 500, 1));
    w.e.ledger().set_timestamp(T);
    let top = n.best_prices(mid, &true);
    assert!(top.complete);
    assert_eq!((top.ask_tick, top.ask_lots), (0, 0));
    assert!(w.market().settle(mid, &1));
    assert_eq!(n.try_merge_sets(a, mid, &1), Err(Ok(Error::Resolved)));
    conserved(&w, &[a, b], &[mid], 200_000_000);
    assert_eq!(
        n.claim(mid, a),
        before
            .cash_atoms
            .checked_add(before.yes.free_atoms)
            .unwrap()
    );
    conserved(&w, &[a, b], &[mid], 200_000_000);
}

#[test]
fn cp08_cash_and_two_claim_books_conserve_through_all_three_outcomes() {
    for (outcome, maker, taker, dust) in [
        (2, 2_540_000, 1_460_000, 0),
        (1, 3_539_999, 460_001, 0),
        (3, 3_039_999, 960_000, 10),
    ] {
        let w = World::new();
        setup(&w);
        let n = w.native();
        let (a, b, mid) = (&w.owner, &w.other, &w.mid);
        let check = || conserved(&w, &[a, b], &[mid], 200_000_000);
        check();
        let bid = n.place_order(a, mid, &order(true, true, 2, 520, 500));
        let ask = n.place_order(a, mid, &order(true, false, 2, 540, 1_500));
        assert_ne!(bid, ask);
        let top = n.best_prices(mid, &true);
        assert_eq!(
            (top.bid_tick, top.ask_tick, top.bid_lots, top.ask_lots),
            (520, 540, 500, 1_500)
        );
        let sell_no = n.place_order(a, mid, &order(false, false, 2, 450, 1));
        assert_eq!(n.best_prices(mid, &false).ask_tick, 450);
        n.cancel(a, mid, &false, &sell_no);
        check();
        assert_eq!(n.place_order(b, mid, &order(true, true, 1, 570, 1_000)), 0);
        assert_eq!(n.account(mid, b).cash_atoms, 460_000);
        assert_eq!(n.account(mid, b).yes.free_atoms, 1_000_000);
        assert_eq!(n.account(mid, a).yes.ask_atoms, 500_000);
        n.transfer_shares(a, b, mid, &false, &1);
        check();
        // Leave both orders resting. Neither a missing keeper nor an open
        // reservation may block the final payout.
        assert!(w.market().try_halt(mid).is_err());
        assert!(w.market().try_settle(mid, &1).is_err());
        w.e.ledger().set_timestamp(T);
        assert!(n
            .try_place_order(a, mid, &order(false, false, 2, 300, 1))
            .is_err());
        assert!(n.try_split_sets(a, mid, &1).is_err());
        assert!(n.try_claim(mid, b).is_err());
        w.e.ledger().set_timestamp(T + 300);
        let h = w.market().halt(mid);
        assert_eq!((h.economic_halt_at, h.oi_halt_lots), (T, 0));
        if outcome == 3 {
            assert!(w.market().settle_invalid(mid));
        } else {
            assert!(w.market().settle(mid, &u32::from(outcome == 2)));
        }
        w.e.set_auths(&[]);
        assert_eq!(n.claim(mid, b), taker);
        check();
        assert_eq!(n.claim(mid, a), maker);
        check();
        assert!(n.try_claim(mid, a).is_err());
        assert_eq!(w.cash(&w.root), dust);
        assert!(!n.order(mid, &true, &ask).unwrap().current);
    }
}

#[test]
fn no_fifo_price_improvement_expiry_and_rollback() {
    let w = World::new();
    setup(&w);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let c = Address::generate(&w.e);
    StellarAssetClient::new(&w.e, &w.token).mint(&c, &10_000_000);
    n.deposit(&c, mid, &1_000_000);
    n.split_sets(&c, mid, &200_000);
    let check = || conserved(&w, &[a, b, &c], &[mid], 210_000_000);
    let first = n.place_order(a, mid, &order(false, false, 2, 450, 50));
    let second = n.place_order(&c, mid, &order(false, false, 2, 450, 100));
    assert!(n
        .try_place_order(b, mid, &order(false, true, 2, 450, 3))
        .is_err());
    assert!(n.try_cancel(b, mid, &false, &first).is_err());
    assert!(n
        .try_place_order(b, mid, &order(true, false, 0, 200, 1))
        .is_err());
    assert!(n
        .try_place_order(b, mid, &order(false, true, 0, 999, 4_000))
        .is_err());
    check();
    assert_eq!(n.place_order(b, mid, &order(false, true, 0, 500, 70)), 0);
    assert!(n.order(mid, &false, &first).is_none());
    assert_eq!(n.order(mid, &false, &second).unwrap().size, 80);
    assert_eq!(n.account(mid, b).cash_atoms, 968_500);
    assert_eq!(n.account(mid, a).cash_atoms, 1_022_500);
    assert_eq!(n.account(mid, &c).cash_atoms, 809_000);
    assert_eq!(n.account(mid, b).no.free_atoms, 70_000);
    let mut exp = order(false, true, 2, 444, 100);
    exp.expiry_ledger = 20;
    let exp_id = n.place_order(b, mid, &exp);
    assert_eq!(n.account(mid, b).no.bid_atoms, 44_400);
    w.e.ledger().set_sequence_number(20);
    assert!(n.order(mid, &false, &exp_id).unwrap().current);
    w.e.ledger().set_sequence_number(21);
    assert!(!n.order(mid, &false, &exp_id).unwrap().current);
    n.place_order(a, mid, &order(false, false, 1, 443, 1));
    assert_eq!(n.account(mid, b).no.bid_atoms, 0);
    assert_eq!(n.account(mid, b).cash_atoms, 968_500);
    n.cancel(&c, mid, &false, &second);
    assert_eq!(n.account(mid, &c).no.free_atoms, 180_000);
    check();
}

#[test]
fn partial_bid_cancel_all_stale_ids_and_self_trade_never_release_twice() {
    let w = World::new();
    setup(&w);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let check = || conserved(&w, &[a, b], &[mid], 200_000_000);
    let bid = n.place_order(b, mid, &order(true, true, 0, 620, 1000));
    assert!(n.try_withdraw(b, mid, &380_001).is_err());
    assert_eq!(n.place_order(a, mid, &order(true, false, 1, 500, 250)), 0);
    assert_eq!(n.account(mid, b).yes.bid_atoms, 465_000);
    assert_eq!(n.account(mid, a).cash_atoms, 1_155_000);
    assert_eq!(n.account(mid, b).yes.free_atoms, 250_000);
    n.cancel_all(b, mid, &true);
    assert_eq!(n.account(mid, b).cash_atoms, 845_000);
    assert_eq!(n.account(mid, b).yes.bid_atoms, 0);
    check();
    let bid2 = n.place_order(b, mid, &order(true, true, 0, 610, 100));
    n.place_order(a, mid, &order(true, false, 1, 615, 10));
    assert_ne!(bid, bid2);
    assert!(n.try_cancel(b, mid, &true, &bid).is_err());
    assert_eq!(n.account(mid, b).yes.bid_atoms, 61_000);
    // A self-cross removes the maker, moves no inventory and unlocks cash once.
    n.place_order(b, mid, &order(true, false, 1, 600, 10));
    assert_eq!(n.account(mid, b).cash_atoms, 845_000);
    assert_eq!(n.account(mid, b).yes.free_atoms, 250_000);
    n.withdraw(b, mid, &845_000);
    assert_eq!(w.cash(b), 98_450_000);
    check();
}

#[test]
fn independent_markets_use_one_root_and_declined_payouts_rollback() {
    let w = World::new();
    setup(&w);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let mut second = w.listing.clone();
    second.market_id = Id::from_array(&w.e, &[22; 32]);
    let id = &second.market_id;
    let m = w.market();
    m.create_market(&second, &m.listing_hash(&second));
    n.deposit(a, id, &1_000_000);
    n.split_sets(a, id, &999_000);
    let ask = n.place_order(a, mid, &order(true, false, 2, 500, 100));
    assert_eq!(n.best_prices(id, &true).ask_tick, 0);
    assert!(n.try_cancel(a, id, &true, &ask).is_err());
    w.e.set_auths(&[]);
    assert!(n
        .try_place_order(a, mid, &order(true, false, 2, 500, 1))
        .is_err());
    assert!(n.try_withdraw(a, id, &1).is_err());
    assert!(n.try_cancel(a, mid, &true, &ask).is_err());
    assert!(n.try_transfer_shares(a, b, id, &true, &1000).is_err());
    w.e.mock_all_auths();
    w.e.ledger().set_timestamp(T);
    m.settle(id, &1);
    let asset = StellarAssetClient::new(&w.e, &w.token);
    asset.set_authorized(a, &false);
    assert!(n.try_claim(id, a).is_err());
    assert_eq!(n.account(id, a).yes.free_atoms, 999_000);
    asset.set_authorized(a, &true);
    w.e.set_auths(&[]);
    assert_eq!(n.claim(id, a), 1_000_000);
    assert_eq!(n.order(mid, &true, &ask).unwrap().size, 100);
    conserved(&w, &[a, b], &[mid, id], 200_000_000);
}

#[test]
fn eight_maker_sweep_limits_work_without_crossing_the_book() {
    let w = World::new();
    setup(&w);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let makers: std::vec::Vec<_> = (1u32..=9)
        .map(|i| {
            let maker = Address::generate(&w.e);
            n.transfer_shares(a, &maker, mid, &true, &10_000);
            n.place_order(
                &maker,
                mid,
                &order(true, false, 2, i.checked_mul(100).unwrap(), 10),
            );
            maker
        })
        .collect();
    let mut users = std::vec![a, b];
    users.extend(makers.iter());
    let check = || conserved(&w, &users, &[mid], 200_000_000);
    check();
    let mut buy = order(true, true, 0, 950, 100);
    buy.max_fills = 9;
    assert_eq!(n.try_place_order(b, mid, &buy), Err(Ok(Error::BadMaxFills)));
    buy.max_fills = 8;
    // A ninth maker still crosses the limit. The unmatched 20 lots must drop.
    assert_eq!(n.place_order(b, mid, &buy), 0);
    let r = w.e.cost_estimate().resources();
    std::println!(
        "8 makers: {} instructions, {} memory bytes, {} entries / {} bytes written, {} event bytes",
        r.instructions,
        r.mem_bytes,
        r.write_entries,
        r.write_bytes,
        r.contract_events_size_bytes
    );
    assert!(r.instructions <= 400_000_000 && r.mem_bytes <= 41_943_040);
    assert!(
        r.write_entries <= 200
            && r.write_bytes <= 132_096
            && r.contract_events_size_bytes <= 16_384
    );
    let top = n.best_prices(mid, &true);
    assert_eq!((top.ask_tick, top.ask_lots, top.bid_tick), (900, 10, 0));
    let buyer = n.account(mid, b);
    assert_eq!(
        (buyer.cash_atoms, buyer.yes.free_atoms, buyer.yes.bid_atoms),
        (964_000, 80_000, 0)
    );
    for (maker, paid) in makers
        .iter()
        .zip([1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 0])
    {
        assert_eq!(n.account(mid, maker).cash_atoms, paid);
    }
    check();
    // A losing holder with no free cash still has a valid zero-valued claim.
    w.e.ledger().set_timestamp(T);
    w.market().settle(mid, &0);
    w.e.set_auths(&[]);
    for user in &users {
        n.claim(mid, user);
    }
    assert_eq!(w.cash(&w.root), 0);
    check();
}

#[test]
fn paged_views_reject_recycled_cursors_and_prune_only_dead_rows() {
    let w = World::new();
    setup(&w);
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    let sell = order(true, false, 2, 700, 1);
    let first = n.place_order(a, mid, &sell);
    let second = n.place_order(a, mid, &sell);
    assert_eq!(
        n.level_orders(mid, &true, &false, &700, &first)
            .first()
            .unwrap()
            .id,
        second
    );
    n.cancel_all(a, mid, &true);
    let top = n.best_prices(mid, &true);
    assert_eq!((top.stale_id, top.ask_lots), (first, 0));
    w.e.set_auths(&[]);
    assert!(n.prune(mid, &true, &first));
    assert!(!n.prune(mid, &true, &first));
    w.e.mock_all_auths();
    let fresh = n.place_order(a, mid, &sell);
    assert_ne!(fresh, first);
    for cursor in [first, u32::MAX] {
        assert!(matches!(
            n.try_level_orders(mid, &true, &false, &700, &cursor),
            Err(Ok(Error::NotLive))
        ));
    }
    w.e.set_auths(&[]);
    assert!(!n.prune(mid, &true, &fresh));
    assert!(n.prune(mid, &true, &second));
    assert_eq!(n.account(mid, a).yes.ask_atoms, 1_000);
    w.e.mock_all_auths();
    for _ in 0..24 {
        n.place_order(a, mid, &sell);
    }
    let top = n.best_prices(mid, &true);
    assert_eq!((top.complete, top.ask_tick, top.ask_lots), (false, 700, 24));
    let page = n.level_orders(mid, &true, &false, &700, &0);
    assert_eq!(page.len(), 24);
    let last = page.last().unwrap().id;
    assert_eq!(n.level_orders(mid, &true, &false, &700, &last).len(), 1);
    w.e.ledger().set_timestamp(T);
    w.e.set_auths(&[]);
    assert!(n.prune(mid, &true, &fresh));
    assert_eq!(n.account(mid, a).yes.ask_atoms, 24_000);
    conserved(&w, &[a, b], &[mid], 200_000_000);
}

#[test]
fn spot_reads_extend_both_book_pages_trader_balances_and_market_ttls() {
    use soroban_sdk::testutils::storage::{Instance, Persistent};
    let w = World::new();
    setup(&w);
    let (e, mid) = (&w.e, &w.mid);
    let n = w.native();
    n.place_order(&w.owner, mid, &order(true, false, 2, 500, 100));
    let who = n.account(mid, &w.owner).trader;
    let ttls = || {
        e.as_contract(&w.root, || {
            let p = e.storage().persistent();
            [
                e.storage().instance().get_ttl(),
                p.get_ttl(&Key::Spot(mid.clone())),
                p.get_ttl(&Key::Totals(mid.clone())),
                p.get_ttl(&Key::Account(mid.clone(), w.owner.clone())),
                p.get_ttl(&Key::Trader(mid.clone(), who)),
                p.get_ttl(&Key::Head(mid.clone(), true)),
                p.get_ttl(&Key::Page(mid.clone(), true, 0, 500 / 16)),
                p.get_ttl(&Key::Page(mid.clone(), true, 1, 0)),
            ]
        })
    };
    let before = ttls();
    let lifetime = before[0];
    assert!(lifetime > e.ledger().get().min_persistent_entry_ttl);
    assert_eq!(before, [lifetime; 8]);
    e.ledger().set_sequence_number(
        e.ledger()
            .sequence()
            .checked_add(lifetime / 2)
            .unwrap()
            .checked_add(1)
            .unwrap(),
    );
    assert!(ttls().iter().all(|x| *x < lifetime / 2));
    assert_eq!(n.best_prices(mid, &true).ask_lots, 100);
    assert_eq!(n.totals(mid).cash_atoms, 2_000_000);
    assert_eq!(ttls(), before);
}

#[test]
fn deposit_requires_exact_sac_authorization_and_failures_create_no_credit() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let w = World::new();
    w.market().create_market(&w.listing, &w.listing_hash());
    let (e, mid, a) = (&w.e, &w.mid, &w.owner);
    let n = w.native();
    assert_eq!(n.try_deposit(a, mid, &0), Err(Ok(Error::ZeroAmount)));
    assert_eq!(n.try_deposit(a, mid, &u128::MAX), Err(Ok(Error::Overflow)));
    assert!(n.try_deposit(a, mid, &10_000_001).is_err());
    let auth = |units: i128| {
        e.mock_auths(&[MockAuth {
            address: a,
            invoke: &MockAuthInvoke {
                contract: &w.root,
                fn_name: "deposit",
                args: (a, mid, 123u128).into_val(e),
                sub_invokes: &[MockAuthInvoke {
                    contract: &w.token,
                    fn_name: "transfer",
                    args: (a, &w.root, units).into_val(e),
                    sub_invokes: &[],
                }],
            },
        }])
    };
    auth(123);
    assert!(n.try_deposit(a, mid, &123).is_err());
    assert_eq!(n.account(mid, a), SpotAccount::default());
    assert_eq!(n.totals(mid).traders, 0);
    assert_eq!(w.cash(&w.root), 0);
    auth(1230);
    n.deposit(a, mid, &123);
    assert_eq!(n.account(mid, a).cash_atoms, 123);
    assert_eq!(w.cash(&w.root), 1230);
    conserved(&w, &[a], &[mid], 100_000_000);
}

#[test]
fn spot_claims_and_optional_token_redemptions_spend_separate_backing() {
    let w = World::new();
    let v = w.ready();
    let n = w.native();
    let (a, b, mid) = (&w.owner, &w.other, &w.mid);
    n.split(mid, a, b, &700_000);
    n.deposit(a, mid, &1_000_000);
    n.split_sets(a, mid, &800_000);
    n.transfer_shares(a, b, mid, &true, &500_000);
    assert_eq!(n.totals(mid).backing_atoms, 800_000);
    assert_eq!(n.vault(mid).outstanding_sets, 700_000);
    assert_eq!(w.cash(&w.root), 17_000_000);
    // Tokens in b's wallet do not add to b's sellable or mergeable book balance.
    assert_eq!(
        n.try_place_order(b, mid, &order(true, false, 2, 500, 501)),
        Err(Ok(Error::InsufficientBalance))
    );
    assert_eq!(
        n.try_merge_sets(b, mid, &1),
        Err(Ok(Error::InsufficientBalance))
    );
    w.e.ledger().set_timestamp(T);
    w.market().settle(mid, &1);
    assert_eq!(n.claim(mid, b), 500_000);
    assert_eq!(TokenClient::new(&w.e, &v.yes).balance(b), 700_000);
    n.sync_resolution(mid);
    assert_eq!(n.redeem(mid, b, b, &700_000, &700_000), 700_000);
    assert_eq!(w.cash(&w.root), 5_000_000);
    assert_eq!(n.claim(mid, a), 500_000);
    assert_eq!(w.cash(&w.root), 0);
    assert_eq!(w.cash(a), 88_000_000);
    assert_eq!(w.cash(b), 12_000_000);
}
