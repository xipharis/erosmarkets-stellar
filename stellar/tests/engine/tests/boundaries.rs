//! What must be refused, and what must survive: authorization, forged prices, address
//! collisions, storage renewal, order pages and custody.

use ed25519_dalek::SigningKey;
use eros_engine_tests::*;
use eros_lens::{DeadOrders, ReservePosition, Screen};
use eros_math::{I256, U256};
use eros_risk::Event;
use eros_shell::generated::OrderPreview;
use eros_shell::types::{BookSide, OrderInfo, PlaceArgs, Touch, VaultBalance};
use eros_shell::vault::{Commit, Key, Payout, Write};
use soroban_sdk::address_payload::AddressPayload;
use soroban_sdk::testutils::storage::{Instance as _, Persistent as _};
use soroban_sdk::testutils::Address as _;
use soroban_sdk::{vec, Address, Bytes, BytesN, Vec};

/// A market with a funded reserve, two funded traders and live fast-start pricing.
fn trading() -> (World, BytesN<32>, Address, Address, Address) {
    let w = World::new(1);
    let m = w.new_market(1, |_| {});
    let (lp, a, b) = (w.wallet(100_000), w.wallet(1_000), w.wallet(1_000));
    w.fund_reserve(&lp, &m, 100_000);
    w.ok::<()>(&w.engine, "activate_market", (&m,));
    w.fund(&a, &m, 1_000);
    w.fund(&b, &m, 1_000);
    w.at(w.now(), 2);
    w.observe(&m, &w.observation(1, Q / 2, 500), &w.signer)
        .unwrap();
    (w, m, lp, a, b)
}

/// Trading opens once the index has a full window.
fn open_for_trading(w: &World, m: &BytesN<32>) {
    for n in 2..42 {
        w.advance(10);
        w.observe(m, &w.observation(n, Q / 2, 500), &w.signer)
            .unwrap();
    }
}

fn commit(w: &World, m: &BytesN<32>) -> Commit {
    Commit {
        market_id: m.clone(),
        signers: Vec::new(&w.env),
        writes: Vec::new(&w.env),
        events: Bytes::new(&w.env),
        payouts: Vec::new(&w.env),
    }
}

#[test]
fn only_pinned_modules_change_state_or_move_funds() {
    let (w, m, _, a, _) = trading();
    let before = w.tokens(&w.vault);
    let key = |x: &Address| w.remote().b32(&eros_shell::convert::key_of(x).unwrap());

    // A stranger holds every authorization of its own, and still cannot pay itself.
    let mut c = commit(&w, &m);
    c.payouts.push_back(Payout {
        owner: key(&a),
        atoms: 1,
    });
    let r = w.call::<()>(&w.vault, "commit", (&a, c.clone()));
    assert_eq!(r, Err("Unauthorized".into()));
    // The lens reads the vault but is not pinned.
    let r = w.call::<()>(&w.vault, "commit", (&w.lens, c.clone()));
    assert_eq!(r, Err("Unauthorized".into()));
    // Naming a pinned module without being it fails its authorization.
    w.env.set_auths(&[]);
    let r = w.call::<()>(&w.vault, "commit", (&w.trade, c));
    assert_eq!(r, Err("trap".into()));
    w.env.mock_all_auths();

    // Even a pinned module cannot rebind an address or touch the vault's own entries.
    for k in [
        Key::Who(key(&a)),
        Key::Modules,
        Key::Global,
        Key::Backstop(m.clone()),
    ] {
        let mut c = commit(&w, &m);
        c.writes.push_back(Write {
            key: k,
            value: Bytes::new(&w.env),
        });
        let r = w.call::<()>(&w.vault, "commit", (&w.trade, c));
        assert_eq!(r, Err("Unauthorized".into()));
    }
    // A payout to a key nobody ever signed for has nowhere to go.
    let mut c = commit(&w, &m);
    c.payouts.push_back(Payout {
        owner: w.id(99),
        atoms: 1,
    });
    let r = w.call::<()>(&w.vault, "commit", (&w.trade, c));
    assert_eq!(r, Err("TransferFailed".into()));
    assert_eq!(w.tokens(&w.vault), before);
}

#[test]
fn modules_must_belong_to_this_vault() {
    let (w, m, _, a, _) = trading();
    let account = Address::generate(&w.env);
    let foreign = w
        .env
        .register(eros_trade::ErosTrade, (Address::generate(&w.env),));
    for bad in [account, w.token.clone(), w.vault.clone(), foreign] {
        let r = w.call::<()>(&w.vault, "set_modules", (vec![&w.env, bad],));
        assert_eq!(r, Err("InvalidDependency".into()));
    }
    // The refused calls left the real set in place.
    assert!(w.place(&a, &m, order(2, true, 490, 500)).unwrap() > 0);
    // Unpinning a module stops it at once.
    let rest = vec![&w.env, w.engine.clone(), w.account.clone()];
    w.ok::<()>(&w.vault, "set_modules", (rest,));
    assert_eq!(
        w.place(&a, &m, order(2, true, 490, 500)),
        Err("Unauthorized".into())
    );
}

#[test]
fn every_owner_and_role_call_needs_its_signature() {
    let (w, m, _, a, _) = trading();
    let hash: BytesN<32> = w.ok(&w.engine, "listing_hash", (w.listing(&w.id(2)),));
    w.env.set_auths(&[]);
    let trap = || Err::<(), String>("trap".into());
    let none = Vec::<u32>::new(&w.env);
    let nothing = Vec::<PlaceArgs>::new(&w.env);
    assert_eq!(w.call(&w.vault, "deposit", (&a, 1i128)), trap());
    assert_eq!(w.call(&w.vault, "withdraw", (&a, 1i128)), trap());
    assert_eq!(w.call(&w.vault, "withdraw_fees", (&a,)), trap());
    assert_eq!(
        w.call(&w.vault, "set_modules", (Vec::<Address>::new(&w.env),)),
        trap()
    );
    assert_eq!(w.call(&w.vault, "upgrade", (w.id(1),)), trap());
    assert_eq!(w.call(&w.vault, "backstop_fund", (&m, 1i128)), trap());
    assert_eq!(w.call(&w.account, "allocate", (&a, &m, 1i128)), trap());
    assert_eq!(
        w.call(&w.account, "allocate_reserve", (&a, &m, 1i128)),
        trap()
    );
    assert_eq!(w.call(&w.account, "release", (&a, &m, 1i128)), trap());
    assert_eq!(w.call(&w.account, "reserve_notice", (&a, &m)), trap());
    assert_eq!(
        w.call(&w.trade, "place_order", (&a, &m, order(2, true, 490, 500))),
        trap()
    );
    assert_eq!(w.call(&w.trade, "cancel", (&a, &m, 1u32)), trap());
    assert_eq!(w.call(&w.trade, "cancel_all", (&a, &m)), trap());
    assert_eq!(w.call(&w.trade, "batch", (&a, &m, none, nothing)), trap());
    assert_eq!(
        w.call(&w.engine, "create_market", (w.listing(&w.id(2)), hash)),
        trap()
    );
    assert_eq!(w.call(&w.engine, "halt", (&m,)), trap());
    assert_eq!(w.call(&w.engine, "settle", (&m, 1u32)), trap());
    assert_eq!(w.call(&w.engine, "settle_invalid", (&m,)), trap());
    assert_eq!(
        w.call(&w.engine, "request_reduce_only", (&w.monitor, &m, w.id(7))),
        trap()
    );

    // With signatures, a signer who does not hold the role is still refused.
    w.env.mock_all_auths();
    for f in ["request_reduce_only", "clear_reduce_only"] {
        let r = w.call::<()>(&w.engine, f, (&a, &m, w.id(7)));
        assert_eq!(r, Err("RiskUnauthorized".into()), "{f}");
    }
    let r = w.call::<()>(&w.engine, "raise_hazards", (&a, &m, w.u(Q), w.u(Q)));
    assert_eq!(r, Err("RiskUnauthorized".into()));
}

#[test]
fn a_listing_is_created_only_as_hashed_and_once() {
    let w = World::new(1);
    let l = w.listing(&w.id(1));
    let h: BytesN<32> = w.ok(&w.engine, "listing_hash", (l.clone(),));
    let mut changed = l.clone();
    changed.scheduled_t += 1;
    assert!(w
        .call::<()>(&w.engine, "create_market", (changed, h.clone()))
        .is_err());
    let mut foreign = l.clone();
    foreign.token = Address::generate(&w.env);
    assert!(w.create(&foreign).is_err());
    w.create(&l).unwrap();
    assert_eq!(w.create(&l), Err("MarketExists".into()));
}

#[test]
fn forged_replayed_and_stale_prices_are_refused() {
    let (w, m, ..) = trading();
    let m2 = w.new_market(2, |_| {});
    w.advance(10);
    let o = w.observation(2, Q / 2, 500);

    let stranger = SigningKey::from_bytes(&[9; 32]);
    assert!(w.observe(&m, &o, &stranger).is_err());

    // A signature over one market or one price is worth nothing for another.
    use ed25519_dalek::Signer;
    let sig = w.signer.sign(&w.observation_message(&m2, &o)).to_bytes();
    let sig = BytesN::<64>::from_array(&w.env, &sig);
    assert!(w
        .call::<()>(&w.account, "submit_observation", (&m, o.clone(), sig))
        .is_err());
    let sig = w.signer.sign(&w.observation_message(&m, &o)).to_bytes();
    let sig = BytesN::<64>::from_array(&w.env, &sig);
    let mut moved = o.clone();
    moved.price_wad = w.u(Q / 2 + 1);
    assert!(w
        .call::<()>(&w.account, "submit_observation", (&m, moved, sig))
        .is_err());

    w.observe(&m, &o, &w.signer).unwrap();
    assert!(w.observe(&m, &o, &w.signer).is_err(), "replay");
    w.advance(10);
    let old = w.observation(1, Q / 2, 500);
    assert!(w.observe(&m, &old, &w.signer).is_err(), "old sequence");
}

#[test]
fn an_account_and_a_contract_with_one_key_never_share_a_balance() {
    let w = World::new(1);
    let raw = SigningKey::from_bytes(&[3; 32]).verifying_key().to_bytes();
    let raw = BytesN::from_array(&w.env, &raw);
    let account = AddressPayload::AccountIdPublicKeyEd25519(raw.clone()).to_address(&w.env);
    let contract = AddressPayload::ContractIdHash(raw).to_address(&w.env);
    // Only the contract can hold this token without an account entry and trustline.
    w.mint(&contract, 10 * USDC);
    w.ok::<()>(&w.vault, "deposit", (&contract, 10 * USDC));
    for f in ["deposit", "withdraw"] {
        let r = w.call::<()>(&w.vault, f, (&account, USDC));
        assert_eq!(r, Err("AddressConflict".into()), "{f}");
    }
    // Nor does the account see the contract's money.
    let r = w.call::<VaultBalance>(&w.vault, "balance", (&account,));
    assert_eq!(r.unwrap_err(), "AddressConflict");
    w.ok::<()>(&w.vault, "withdraw", (&contract, 10 * USDC));
    assert_eq!(w.tokens(&contract), 10 * USDC);
}

#[test]
fn reading_a_market_keeps_everything_it_needs_alive() {
    let (w, m, _, a, _) = trading();
    let key = w.remote().b32(&eros_shell::convert::key_of(&a).unwrap());
    let ttl = |k: &Key| {
        w.env
            .as_contract(&w.vault, || w.env.storage().persistent().get_ttl(k))
    };
    let watched = [
        Key::Config(m.clone()),
        Key::Core(m.clone()),
        Key::Trader(m.clone(), key.clone()),
        Key::Who(key.clone()),
        Key::Funds(key),
    ];
    w.mint(&a, 11);
    // Eleven active 25-day months: far past any single entry's 60-day lifetime.
    for _ in 0..11 {
        w.at(w.now() + 60, w.env.ledger().sequence() + 432_000);
        w.ok::<()>(&w.vault, "deposit", (&a, 1i128));
        w.ok::<()>(&w.trade, "cancel_all", (&a, &m));
    }
    for k in &watched {
        assert!(ttl(k) >= eros_shell::TTL_THRESHOLD, "left {}", ttl(k));
    }
    for c in [&w.vault, &w.trade] {
        let left = w
            .env
            .as_contract(c, || w.env.storage().instance().get_ttl());
        assert!(left >= eros_shell::TTL_THRESHOLD);
    }
}

#[test]
fn order_pages_refuse_a_cursor_that_no_longer_names_an_order() {
    let (w, m, _, a, b) = trading();
    let page = |after: u32| {
        w.call::<Vec<OrderInfo>>(&w.lens, "level_orders", (&m, true, 490u32, after))
            .map(|v| v.iter().collect::<std::vec::Vec<_>>())
    };
    let mut p = order(2, true, 490, 500);
    let first = w.place(&a, &m, p.clone()).unwrap();
    p.expiry_ledger = w.env.ledger().sequence() + 3;
    let second = w.place(&b, &m, p.clone()).unwrap();
    let ids = |v: &[OrderInfo]| v.iter().map(|o| o.id).collect::<std::vec::Vec<_>>();
    assert_eq!(ids(&page(0).unwrap()), [first, second]);
    assert_eq!(ids(&page(first).unwrap()), [second]);
    assert!(page(0).unwrap().iter().all(|o| o.current));

    // The slot is reused at the same price: the old id must not silently skip the new order.
    w.ok::<()>(&w.trade, "cancel", (&a, &m, first));
    p.expiry_ledger = 0;
    let third = w.place(&a, &m, p).unwrap();
    assert_eq!(
        third & eros_book::SLOT_MASK,
        first & eros_book::SLOT_MASK,
        "slot reused"
    );
    assert_eq!(ids(&page(0).unwrap()), [second, third]);
    for stale in [first, eros_book::SLOT_MASK, u32::MAX] {
        assert_eq!(page(stale).unwrap_err(), "NotLive");
    }

    // Inclusive expiry: current through its ledger, not after.
    let at = |n: u32| w.at(w.now() + 5, w.env.ledger().sequence() + n);
    let current = || {
        page(0)
            .unwrap()
            .iter()
            .map(|o| o.current)
            .collect::<std::vec::Vec<_>>()
    };
    at(3);
    assert_eq!(current(), [true, true]);
    at(1);
    assert_eq!(current(), [false, true]);
}

#[test]
fn compact_event_integers_decode_to_the_same_value() {
    let w = World::new(1);
    let one = U256::from(1u64);
    let mut us = std::vec![U256::ZERO, U256::MAX];
    let mut is = std::vec![I256::ZERO, I256::MIN, I256::MAX];
    for bits in 0..255u32 {
        let p = one << usize::try_from(bits).unwrap();
        us.extend([p, p - one]);
        let s = I256::try_from(p).unwrap();
        is.extend([s, -s, s - I256::ONE, -s - I256::ONE]);
    }
    for (n, i) in is.iter().enumerate() {
        let u = us[n % us.len()];
        let mut b = std::vec::Vec::new();
        let e = Event::CashAllocated {
            owner: [5; 32],
            atoms: u,
            cash_q: *i,
        };
        eros_shell::generated::encode(&e, &mut b);
        let d = w.decode(&b);
        assert_eq!(d.len(), 1);
        assert_eq!(d[0]["atoms"], u.to_string());
        assert_eq!(d[0]["cash_q"], i.to_string());
    }
}

#[test]
fn atoms_are_conserved_from_deposit_to_the_last_claim() {
    let (w, m, lp, a, b) = trading();
    let keeper = w.wallet(0);
    let owners = [&lp, &a, &b, &keeper, &w.treasury];
    let total = 102_000 * USDC;
    let check = || w.check_custody(&owners, &[&m], total);
    check();
    // Nothing leaves a market before its first complete price window.
    let early = w.call::<()>(&w.account, "release", (&a, &m, 100 * USDC));
    assert_eq!(early, Err("Rejected".into()));

    // Give the index its window, then trade 0.5 claim at 0.50 and settle YES.
    open_for_trading(&w, &m);
    w.ok::<()>(&w.account, "release", (&a, &m, 100 * USDC));
    w.ok::<()>(&w.vault, "withdraw", (&a, 40 * USDC));
    check();
    assert_eq!(w.tokens(&a), 40 * USDC);
    // More than the free balance never leaves.
    assert!(w.call::<()>(&w.vault, "withdraw", (&a, 61 * USDC)).is_err());

    w.place(&a, &m, order(0, false, 500, 500)).unwrap();
    w.place(&b, &m, order(0, true, 500, 500)).unwrap();
    assert!(w.events().iter().any(|e| e["event"] == "Fill"));
    check();
    let _: eros_interfaces::HaltInfo = w.ok(&w.engine, "halt", (&m,));
    let outcome = || w.ok::<eros_interfaces::OutcomeState>(&w.engine, "outcome_state", (&m,));
    assert_eq!((outcome().halted, outcome().final_outcome), (true, 0));
    assert!(w.ok::<bool>(&w.engine, "settle", (&m, 1u32)));
    assert_eq!(
        (outcome().final_outcome, outcome().invalid_price_wad),
        (2, None)
    );
    for f in ["prepare_snapshot_chunk", "prepare_payout_chunk"] {
        for _ in 0..10 {
            if w.call::<eros_shell::types::Progress>(&w.engine, f, (&m, 8u64))
                .map_or(true, |p| p.done)
            {
                break;
            }
        }
    }
    w.ok::<bool>(&w.engine, "finish_preparation", (&m,));
    let (pa, pb): (i128, i128) = (
        w.ok(&w.account, "claim", (&m, &a)),
        w.ok(&w.account, "claim", (&m, &b)),
    );
    // 500 lots = 0.5 claim at 0.50: YES moves 0.25 USDC, before fees, from seller to buyer.
    assert!(pa < 900 * USDC - 249_000 && pa > 899 * USDC, "{pa}");
    assert!(
        pb > 1_000 * USDC + 200_000 && pb <= 1_000 * USDC + 250_000,
        "{pb}"
    );
    assert!(w.call::<i128>(&w.account, "claim", (&m, &a)).is_err());
    check();
}

#[test]
fn quoted_depth_counts_only_orders_that_can_fill() {
    let (w, m, _, a, b) = trading();
    let touch = || {
        let t: Touch = w.ok(&w.lens, "best_prices", (&m,));
        assert!(t.complete);
        (t.bid_tick, t.bid_lots, t.ask_tick, t.ask_lots)
    };
    let bids = || {
        let s: BookSide = w.ok(&w.lens, "book_side", (&m, true, 10u32));
        assert!(s.complete);
        s.levels
            .iter()
            .map(|l| (l.tick, l.lots))
            .collect::<std::vec::Vec<_>>()
    };
    let mut brief = order(2, true, 492, 200);
    brief.expiry_ledger = w.env.ledger().sequence() + 2;
    w.place(&b, &m, brief).unwrap();
    w.place(&a, &m, order(2, true, 490, 500)).unwrap();
    w.place(&b, &m, order(2, true, 490, 300)).unwrap();
    w.place(&b, &m, order(2, false, 510, 100)).unwrap();
    assert_eq!(touch(), (492, 200, 510, 100));
    assert_eq!(bids(), [(492, 200), (490, 800)]);
    // The best bid expires, then one owner invalidates every order at once: both leave rows
    // behind in storage that nobody can trade against.
    w.at(w.now() + 15, w.env.ledger().sequence() + 3);
    assert_eq!(bids(), [(490, 800)]);
    w.ok::<()>(&w.trade, "cancel_all", (&a, &m));
    assert_eq!(bids(), [(490, 300)]);
    w.ok::<()>(&w.trade, "cancel_all", (&b, &m));
    assert_eq!(touch(), (0, 0, 0, 0));

    // The last second before the scheduled end still quotes; the end itself does not, even though
    // nobody has recorded the halt yet.
    assert_ne!(w.place(&a, &m, order(2, true, 480, 40)).unwrap(), 0);
    let t = w.state(&m).m.acct.scheduled_t;
    let ledger = w.env.ledger().sequence();
    w.at(t - 1, ledger);
    let q: Touch = w.ok(&w.lens, "best_prices", (&m,));
    assert_ne!(q.bid_lots, 0);
    w.at(t, ledger);
    let q: Touch = w.ok(&w.lens, "best_prices", (&m,));
    assert_eq!((q.bid_lots, q.ask_lots, q.complete), (0, 0, true));
}

#[test]
fn dead_orders_in_front_can_be_cleared_without_trading() {
    let (w, m, _, a, b) = trading();
    open_for_trading(&w, &m);
    let dead = |bids: bool| w.ok::<DeadOrders>(&w.lens, "dead_orders_ahead", (&m, bids));
    let taker = |tick, size, max_fills| {
        let mut p = order(1, true, tick, size);
        p.max_fills = max_fills;
        w.place(&a, &m, p).unwrap();
        w.state(&m).m.acct.oi_all_lots.get()
    };
    for tick in [505, 505, 508] {
        w.place(&a, &m, order(2, false, tick, 100)).unwrap();
    }
    w.place(&b, &m, order(2, true, 490, 100)).unwrap();
    assert_eq!(dead(false), DeadOrders { count: 0, tick: 0 });
    w.ok::<()>(&w.trade, "cancel_all", (&a, &m));
    w.place(&b, &m, order(2, false, 510, 100)).unwrap();
    w.place(&a, &m, order(2, false, 512, 100)).unwrap();
    // Three in front of the live 510; the bids have none.
    assert_eq!(
        dead(false),
        DeadOrders {
            count: 3,
            tick: 508
        }
    );
    assert_eq!(dead(true), DeadOrders { count: 0, tick: 0 });
    // They use up a taker who only looks at two orders, and what is left still counts.
    assert_eq!(taker(510, 100, 2), U256::ZERO);
    assert_eq!(
        dead(false),
        DeadOrders {
            count: 1,
            tick: 508
        }
    );
    // Clearing the exact number trades nothing. After that one look is enough to fill.
    assert_eq!(taker(508, 100, 1), U256::ZERO);
    assert_eq!(dead(false), DeadOrders { count: 0, tick: 0 });
    assert_eq!(taker(510, 100, 1), eros_math::num::u(100));
}

#[test]
fn reserve_money_never_silently_becomes_a_donation() {
    let w = World::new(1);
    let m = w.new_market(1, |_| {});
    let lp = w.wallet(1_000);
    w.fund_reserve(&lp, &m, 500);
    let gift = |f: &str| w.call::<()>(&w.account, f, (&lp, &m, 100 * USDC));
    w.ok::<()>(&w.vault, "deposit", (&lp, 500 * USDC));
    let shares = || w.state(&m).rv.total_shares.get();
    let before = shares();
    assert_eq!(gift("donate_reserve"), Err("BadState".into()));
    w.ok::<()>(&w.engine, "activate_market", (&m,));
    // A deposit that was in flight when the market opened is returned, not swallowed.
    assert_eq!(gift("allocate_reserve"), Err("BadState".into()));
    assert_eq!(w.free(&lp), 500 * USDC);
    gift("donate_reserve").unwrap();
    assert_eq!((w.free(&lp), shares()), (400 * USDC, before));
}

#[test]
fn the_vault_does_not_hand_out_its_own_entries() {
    let (w, m, _, a, _) = trading();
    w.mint(&w.allocator, 5);
    w.ok::<()>(&w.vault, "backstop_fund", (&m, 5i128));
    let who = Key::Who(w.remote().b32(&eros_shell::convert::key_of(&a).unwrap()));
    let keys = vec![&w.env, who, Key::Backstop(m.clone()), Key::Core(m)];
    let out: Vec<Option<Bytes>> = w.ok(&w.vault, "load", (keys,));
    let seen: std::vec::Vec<bool> = out.iter().map(|x| x.is_some()).collect();
    assert_eq!(seen, [false, false, true]);
}

/// What a trader sees before and after each step. Expected values are hand arithmetic: a $0.51 buy
/// of 1,000 lots (1 claim) costs $0.51; the mark stays 0.50.
fn idle_version(s: &Screen) -> u64 {
    s.trader.get(0).unwrap().position_version
}

#[test]
fn one_screen_tells_the_whole_story_at_one_ledger() {
    let (w, m, _, a, b) = trading();
    open_for_trading(&w, &m);
    let new = w.wallet(100);
    let see = |who: Option<&Address>| -> Screen { w.ok(&w.lens, "screen", (&m, who.cloned())) };

    // Without a viewer: the market only.
    let s = see(None);
    assert_eq!((s.ledger, s.time), (w.env.ledger().sequence(), w.now()));
    assert!(s.trader.is_empty() && s.free_atoms == 0 && !s.terms.halted);
    assert_eq!((s.terms.min_order_lots, s.terms.max_traders), (1, 1024));
    assert_eq!(s.terms.deployment_cap_x, w.u(5));

    // A deposit is visible before the first allocation makes an account.
    w.ok::<()>(&w.vault, "deposit", (&new, 100 * USDC));
    let s = see(Some(&new));
    assert_eq!((s.free_atoms, s.trader.len()), (100 * USDC, 0));

    // An unfunded order cannot be previewed; the same order with money added can, and trying it
    // changes nothing.
    let try_order = |atoms: i128, lots: u64| {
        w.call::<OrderPreview>(
            &w.lens,
            "preview_funded_order",
            (&m, &new, atoms, true, 510u32, lots),
        )
    };
    assert_eq!(try_order(0, 1000), Err("UnknownTrader".into()));
    let full = try_order(51 * USDC / 100, 1000).unwrap();
    assert_eq!((full.rejection, full.accepted_cap_lots), (0, 1000));
    assert_eq!(see(Some(&new)), s, "a what-if leaves no trace");

    // The preview's answer is the real one.
    w.ok::<()>(&w.account, "allocate", (&new, &m, 51 * USDC / 100));
    let id = see(Some(&new)).trader.get(0).unwrap().id;
    let real: OrderPreview = w.ok(
        &w.lens,
        "preview_order",
        (&m, id, true, 510u32, 1000u64, false),
    );
    assert_eq!(
        (real.required_im_q, real.e_min_q),
        (full.required_im_q, full.e_min_q)
    );

    // Trade 1 claim at 0.51, and keep two more orders resting.
    w.ok::<()>(&w.account, "allocate", (&new, &m, 10 * USDC));
    w.place(&b, &m, order(2, false, 510, 1000)).unwrap();
    w.place(&new, &m, order(0, true, 510, 1000)).unwrap();
    let resting = w.place(&new, &m, order(2, true, 480, 10)).unwrap();
    let expiring = {
        let mut o = order(2, true, 481, 10);
        o.expiry_ledger = w.env.ledger().sequence() + 1;
        w.place(&new, &m, o).unwrap()
    };
    assert!(resting != 0 && expiring != 0);
    let orders = || -> std::vec::Vec<u32> {
        let v: Vec<OrderInfo> = w.ok(&w.lens, "open_orders", (&m, id));
        v.iter().map(|o| o.id).collect()
    };
    assert_eq!(orders(), [expiring, resting]);
    let s = see(Some(&new));
    let t = s.trader.get(0).unwrap();
    assert_eq!(s.terms.oi_lots, w.u(1000));
    assert_eq!((idle_version(&see(Some(&a))), t.position_version), (0, 1));
    assert_eq!(
        t.preview.position_lots,
        soroban_sdk::I256::from_i32(&w.env, 1000)
    );
    assert_eq!(t.preview, w.ok(&w.lens, "preview_account", (&m, id)));
    assert_eq!(t.risk, w.ok(&w.lens, "account_risk", (&m, id)));

    // The releasable amount is exact: one atom more is refused.
    let release = |atoms: i128| w.call::<()>(&w.account, "release", (&new, &m, atoms));
    let (mut lo, mut hi) = (t.release_min_atoms, t.release_max_atoms);
    assert!(lo == 0 && hi > 0, "a position holds something back");
    while lo != hi {
        (lo, hi) = w.ok(&w.lens, "releasable", (&m, id, lo, hi));
    }
    assert!(lo > 0);
    assert_eq!(release(lo + 1), Err("Rejected".into()));
    release(lo).unwrap();

    w.at(w.now() + 10, w.env.ledger().sequence() + 2);
    assert_eq!(orders(), [resting]);
    w.ok::<()>(&w.trade, "cancel_all", (&new, &m));
    assert!(orders().is_empty());
    let idle = see(Some(&a)).trader.get(0).unwrap();
    let all = 1_000 * USDC;
    assert_eq!((idle.release_min_atoms, idle.release_max_atoms), (all, all));
    w.print_costs();
}

#[test]
fn a_reserve_holder_can_follow_their_notice() {
    let (w, m, lp, a, _) = trading();
    let see = |who: &Address| -> ReservePosition { w.ok(&w.lens, "reserve_position", (&m, who)) };
    let (all, none) = (w.u(100_000 * USDC as u128), w.u(0));

    // One seeder holds every share, one share per atom. Nothing can be redeemed yet.
    let p = see(&lp);
    assert_eq!((p.holders, &p.total_shares, &p.shares), (1, &all, &all));
    assert_eq!((&p.noticed_shares, p.notice_at), (&none, 0));

    // A notice locks in the full holding from this moment, and still redeems nothing before settlement.
    w.advance(60);
    w.ok::<()>(&w.account, "reserve_notice", (&lp, &m));
    let p = see(&lp);
    assert_eq!((&p.noticed_shares, p.notice_at), (&all, w.now()));
    assert_eq!((&p.redeemable_shares, &p.prepared_atoms), (&none, &none));

    // A trader sees the same totals and no position.
    let p = see(&a);
    assert_eq!((&p.total_shares, &p.shares, p.notice_at), (&all, &none, 0));
}
