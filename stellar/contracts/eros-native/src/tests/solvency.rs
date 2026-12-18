//! Independent conservation checks with the CP08 case count, seed and action range.
use super::*;
use proptest::test_runner::{Config as TestConfig, RngSeed};
use trading::{conserved, order, setup};

fn cases() -> TestConfig {
    TestConfig {
        cases: 12,
        rng_seed: RngSeed::Fixed(803_034),
        failure_persistence: None,
        ..TestConfig::default()
    }
}

// The generated quantities can exceed the current free balance. Every other
// error, including a conversion error or host abort, must fail the test.
fn funded<T, E>(result: Result<Result<T, E>, Result<Error, soroban_sdk::InvokeError>>) {
    assert!(matches!(
        result,
        Ok(Ok(_)) | Err(Ok(Error::InsufficientBalance))
    ));
}

proptest::proptest! {
    #![proptest_config(cases())]

    #[test]
    fn spot_book_conserves_at_every_step(
        outcome in 1u32..=3,
        steps in proptest::collection::vec((0u8..7, 0usize..2, proptest::bool::ANY, 1u32..=999, 1u64..251), 24..61),
    ) {
        book_path(outcome, steps);
    }

    #[test]
    fn vault_solvency_under_churn(
        price_millis in 0u64..=1_000,
        steps in proptest::collection::vec((0u8..5, 0usize..2, 0usize..2, 1u64..251), 24..61),
    ) {
        token_path(price_millis, steps);
    }
}

type BookAction = (u8, usize, bool, u32, u64);
type TokenAction = (u8, usize, usize, u64);

fn book_path(outcome: u32, steps: std::vec::Vec<BookAction>) {
    let w = World::new();
    setup(&w);
    let (n, mid) = (w.native(), &w.mid);
    let users = [&w.owner, &w.other];
    n.split_sets(&w.other, mid, &500_000);
    let check = || conserved(&w, &users, &[mid], 200_000_000);
    for (op, i, yes, tick, size) in steps {
        let a = users[i];
        let b = users[i ^ 1];
        let amount = u128::from(size);
        match op {
            0 | 1 => funded(n.try_place_order(a, mid, &order(yes, op == 1, 0, tick, size))),
            2 => n.cancel_all(a, mid, &yes),
            3 => funded(n.try_merge_sets(a, mid, &amount)),
            4 => funded(n.try_split_sets(a, mid, &amount)),
            5 => funded(n.try_transfer_shares(a, b, mid, &yes, &amount)),
            _ => funded(n.try_withdraw(a, mid, &amount)),
        }
        check();
    }
    w.e.ledger().set_timestamp(T);
    if outcome == 3 {
        w.market().settle_invalid(mid);
    } else {
        w.market().settle(mid, &u32::from(outcome == 2));
    }
    w.e.set_auths(&[]);
    let mut odd = 0i128;
    for user in users {
        let a = n.account(mid, user);
        let yes = a.yes.free_atoms.checked_add(a.yes.ask_atoms).unwrap();
        let no = a.no.free_atoms.checked_add(a.no.ask_atoms).unwrap();
        let shares = yes.checked_add(no).unwrap();
        let value = match outcome {
            1 => no,
            2 => yes,
            _ => {
                odd = odd
                    .checked_add(i128::try_from(shares % 2).unwrap())
                    .unwrap();
                shares / 2
            }
        };
        let cash = a
            .cash_atoms
            .checked_add(a.yes.bid_atoms)
            .unwrap()
            .checked_add(a.no.bid_atoms)
            .unwrap();
        assert_eq!(n.claim(mid, user), cash.checked_add(value).unwrap());
        check();
    }
    assert_eq!(w.cash(&w.root), odd.checked_mul(5).unwrap());
}

// Per-mille calculation independent of the contract's 256-bit fixed point math.
fn value([yes, no]: [u64; 2], price: u64) -> u64 {
    let long = yes.checked_mul(price).unwrap();
    let short = no
        .checked_mul(1_000u64.checked_sub(price).unwrap())
        .unwrap();
    long.checked_add(short).unwrap() / 1_000
}

// The registry fixture supplies an arbitrary captured INVALID price. Real
// oracle acceptance and engine price capture run in market_workflow.
fn token_path(price: u64, steps: std::vec::Vec<TokenAction>) {
    let w = World::new();
    let (e, n, mid) = (&w.e, w.native(), &w.mid);
    let v = w.vault();
    let target = e.register(Fixture, ());
    let engine = FixtureClient::new(e, &target);
    let mut state = OutcomeState {
        halted: false,
        final_outcome: 0,
        invalid_price_wad: None,
        snapshot_id: mid.clone(),
    };
    engine.set_state(&state);
    w.registry().set_binding(&OutcomeBinding {
        target: target.clone(),
        ..w.binding()
    });
    assert_eq!(n.bind_market(mid), target);
    StellarAssetClient::new(e, &w.token).mint(&w.other, &100_000_000);
    let users = [&w.owner, &w.other];
    let collateral = TokenClient::new(e, &w.token);
    let sides = [&v.yes, &v.no];
    let tokens = sides.map(|id| TokenClient::new(e, id));
    let units = |atoms: u64| i128::from(atoms).checked_mul(10).unwrap();
    let (mut sets, mut paid, mut donations) = (0u64, 0u64, 0u64);
    let mut held = [[0u64; 2]; 2];
    let mut removed = [0u64; 2];
    let mut cash = [10_000_000u64; 2];
    let mut actions: std::vec::Vec<TokenAction> = std::vec![
        (0, 0, 0, 2_000),
        (0, 1, 0, 1_800),
        (2, 0, 0, 1_000),
        (2, 0, 0, 23),
        (1, 1, 0, 3),
        (3, 1, 1, 5),
        (4, 1, 0, 7),
    ];
    actions.extend(steps);
    let latch = actions.len() / 2;
    actions.insert(latch, (0, 0, 1, 3));
    for (step, (op, i, side, qty)) in actions.into_iter().enumerate() {
        let j = i ^ 1;
        let (a, b) = (users[i], users[j]);
        if step == latch {
            let p = U256::from_u128(e, u128::from(price).checked_mul(WAD / 1_000).unwrap());
            state.halted = true;
            state.final_outcome = 3;
            state.invalid_price_wad = Some(p.clone());
            engine.set_state(&state);
            assert_eq!(n.sync_resolution(mid), p);
            let one = U256::from_u32(e, 1);
            assert_eq!(n.view_redeem_value(mid, &one, &one), one);
        }
        match (op, step >= latch) {
            (0, false) => {
                n.split(mid, a, b, &qty);
                for x in &mut held[j] {
                    *x = x.checked_add(qty).unwrap();
                }
                cash[i] = cash[i].checked_sub(qty).unwrap();
                sets = sets.checked_add(qty).unwrap();
            }
            (1, false) => {
                let amount = qty.min(held[i][0]).min(held[i][1]);
                if amount > 0 {
                    n.merge(mid, a, b, &amount);
                    for x in &mut held[i] {
                        *x = x.checked_sub(amount).unwrap();
                    }
                    cash[j] = cash[j].checked_add(amount).unwrap();
                    sets = sets.checked_sub(amount).unwrap();
                }
            }
            (0 | 1, true) => {
                let mut burn = [0u64; 2];
                burn[side] = qty.min(held[i][side]);
                if op == 0 {
                    burn[side ^ 1] = qty.div_ceil(2).min(held[i][side ^ 1]);
                }
                if burn != [0, 0] {
                    let expected = value(burn, price);
                    assert_eq!(n.redeem(mid, a, b, &burn[0], &burn[1]), expected);
                    for (s, x) in burn.into_iter().enumerate() {
                        held[i][s] = held[i][s].checked_sub(x).unwrap();
                        removed[s] = removed[s].checked_add(x).unwrap();
                    }
                    cash[j] = cash[j].checked_add(expected).unwrap();
                    paid = paid.checked_add(expected).unwrap();
                }
            }
            (2 | 3, _) => {
                let amount = qty.min(held[i][side]);
                if amount > 0 {
                    held[i][side] = held[i][side].checked_sub(amount).unwrap();
                    if op == 2 {
                        let cost = amount.div_ceil(2);
                        tokens[side].transfer(a, b, &i128::from(amount));
                        collateral.transfer(b, a, &units(cost));
                        held[j][side] = held[j][side].checked_add(amount).unwrap();
                        cash[i] = cash[i].checked_add(cost).unwrap();
                        cash[j] = cash[j].checked_sub(cost).unwrap();
                    } else {
                        tokens[side].burn(a, &i128::from(amount));
                        removed[side] = removed[side].checked_add(amount).unwrap();
                    }
                }
            }
            (4, _) => {
                collateral.transfer(a, &w.root, &units(qty));
                cash[i] = cash[i].checked_sub(qty).unwrap();
                donations = donations.checked_add(qty).unwrap();
            }
            _ => unreachable!(),
        }
        let vault = n.vault(mid);
        assert_eq!(vault.resolved, step >= latch);
        assert_eq!(vault.outstanding_sets, u128::from(sets));
        assert_eq!(vault.total_redeemed_atoms, u128::from(paid));
        let remaining = sets.checked_sub(paid).unwrap();
        assert_eq!(
            w.cash(&w.root),
            units(remaining.checked_add(donations).unwrap())
        );
        let supply = removed.map(|x| sets.checked_sub(x).unwrap());
        for (idx, who) in users.into_iter().enumerate() {
            assert_eq!(w.cash(who), units(cash[idx]));
            for (s, token) in tokens.iter().enumerate() {
                assert_eq!(token.balance(who), i128::from(held[idx][s]));
            }
            assert_eq!(
                NativeClient::new(e, sides[idx]).total_supply(),
                i128::from(supply[idx])
            );
            assert_eq!(held[0][idx].checked_add(held[1][idx]), Some(supply[idx]));
        }
        if vault.resolved {
            assert!(value(supply, price) <= remaining);
        } else {
            assert_eq!(remaining, sets);
        }
    }
}
