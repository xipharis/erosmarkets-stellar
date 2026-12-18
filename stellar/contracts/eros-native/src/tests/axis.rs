//! Execute client-generated ScVals against the testnet AXIS WASM in a
//! local host. No network or signing. Only Beam and wallet auth are mocked
//! here, in addition to World's dummy listing registry.
use super::*;
use soroban_sdk::{xdr::FromXdr, Bytes, Symbol, Vec};
const AXIS: &str = "CCS2SLLUZL6NTDK6FJWACLR3ZBO6I6F4C5SUYKF47GHMV576NZS5AXIS";

#[contracttype]
#[derive(Clone)]
enum Asset {
    Stellar(Address),
}
#[contracttype]
#[derive(Clone)]
enum FeeConfig {
    Some((Address, i128)),
    None,
}
#[contracttype]
#[derive(Clone)]
struct PriceData {
    price: i128,
    timestamp: u64,
}

#[contract]
struct MockBeam;
#[contractimpl]
impl MockBeam {
    pub fn __constructor(e: Env, sac: Address) {
        e.storage().instance().set(&symbol_short!("sac"), &sac);
    }
    pub fn decimals() -> u32 {
        7
    }
    pub fn fee_config(e: Env) -> FeeConfig {
        FeeConfig::Some((e.current_contract_address(), 1))
    }
    pub fn expires(e: Env, asset: Asset) -> Option<u64> {
        let Asset::Stellar(addr) = asset;
        if addr
            != e.storage()
                .instance()
                .get::<_, Address>(&symbol_short!("sac"))
                .unwrap()
        {
            soroban_sdk::panic_with_error!(&e, Error::WrongInstance)
        }
        None
    }
    pub fn lastprice(e: Env, _caller: Address, _asset: Asset) -> Option<PriceData> {
        Some(PriceData {
            price: 10_000_000,
            timestamp: e.ledger().timestamp(),
        })
    }
    pub fn track(
        e: Env,
        _sponsor: Address,
        _consumer: Address,
        assets: Vec<Asset>,
        _amount: i128,
    ) -> Vec<u64> {
        Vec::from_iter(&e, assets.iter().map(|_| 9_000_000))
    }
    pub fn tracked_until(e: Env, _consumer: Address, assets: Vec<Asset>) -> Vec<u64> {
        Vec::from_iter(&e, assets.iter().map(|_| 9_000_000))
    }
}

fn arg(e: &Env, hex: &str) -> Val {
    let data = hex
        .as_bytes()
        .chunks_exact(2)
        .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
        .collect::<std::vec::Vec<_>>();
    Val::from_xdr(e, &Bytes::from_slice(e, &data)).unwrap()
}

#[test]
#[ignore = "requires AXIS_TEST_WASM, EROS_TEST_WASM and Node with the Stellar SDK"]
fn axis_offers_bids_halt_and_redemption() {
    let w = World::new();
    let e = &w.e;
    let v = w.ready();
    let n = w.native();
    let (a, b) = (&w.owner, &w.other);
    StellarAssetClient::new(e, &w.token).mint(b, &100_000_000);
    n.split(&w.mid, a, a, &1_000_000);
    let beam = e.register(MockBeam, (&w.token,));
    let code = std::fs::read(std::env::var("AXIS_TEST_WASM").unwrap()).unwrap();
    let axis = Address::from_str(e, AXIS);
    e.register_at(
        &axis,
        code.as_slice(),
        (Address::generate(e), beam, 2_000_000i128),
    );
    let out = std::process::Command::new("node")
        .current_dir("../../clients")
        .args([
            "--import",
            "tsx",
            "../contracts/eros-native/tests/axis-operations.mjs",
        ])
        .args(
            [&w.token, &v.yes, &v.no, &w.root, a, b]
                .map(|addr| std::format!("{}", addr.to_string())),
        )
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        std::string::String::from_utf8_lossy(&out.stderr)
    );
    let script = std::string::String::from_utf8(out.stdout).unwrap();
    assert_eq!(script.lines().count(), 10);
    let yes = TokenClient::new(e, &v.yes);
    let no = TokenClient::new(e, &v.no);
    type Fill = (i128, i128, Option<u128>);
    for (i, line) in script.lines().enumerate() {
        let mut words = line.split_whitespace();
        let name = Symbol::new(e, words.next().unwrap());
        let args = Vec::from_iter(e, words.map(|x| arg(e, x)));
        match i {
            0 | 1 => {
                let until = e.invoke_contract::<Vec<u64>>(&axis, &name, args);
                assert!(!until.is_empty());
            }
            4 | 5 => {
                let _ = e.invoke_contract::<Vec<u128>>(&axis, &name, args);
                assert_eq!(yes.allowance(a, &axis), if i == 4 { 500_000 } else { 0 });
            }
            9 => {
                e.ledger().set_timestamp(T);
                // FOK skips the expired maker. Demand AXIS NotFilled (709)
                // specifically so an unrelated failure cannot pass this test.
                assert!(matches!(
                    e.try_invoke_contract::<Fill, soroban_sdk::InvokeError>(&axis, &name, args),
                    Err(Ok(soroban_sdk::InvokeError::Contract(709)))
                ));
            }
            _ => {
                let fill = e.invoke_contract::<Fill>(&axis, &name, args);
                // A matched maker authorized their spending cap at order
                // placement. Crossing it must not request a second signature.
                let auths = e.auths();
                assert_eq!(auths.len(), 1);
                assert_eq!(&auths[0].0, if matches!(i, 3 | 6) { b } else { a });
                match i {
                    2 | 6 | 8 => assert!(fill.2.is_some()),
                    3 => assert_eq!(fill, (2_700_000, 500_000, None)),
                    7 => assert_eq!(fill, (1_000_000, 5_000_000, None)),
                    _ => unreachable!(),
                }
            }
        }
        assert_eq!(w.cash(a) + w.cash(b) + w.cash(&w.root), 200_000_000);
        assert_eq!(w.cash(&w.root), 10_000_000);
        assert_eq!(yes.balance(a) + yes.balance(b), 1_000_000);
        assert_eq!(no.balance(a) + no.balance(b), 1_000_000);
    }
    assert_eq!((w.cash(a), w.cash(b)), (97_700_000, 92_300_000));
    assert_eq!((yes.balance(a), yes.balance(b)), (500_000, 500_000));
    assert_eq!((no.balance(a), no.balance(b)), (0, 1_000_000));
    assert!(w.market().settle_invalid(&w.mid));
    n.sync_resolution(&w.mid);
    assert_eq!(n.redeem(&w.mid, a, a, &500_000, &0), 250_000);
    assert_eq!(n.redeem(&w.mid, b, b, &500_000, &1_000_000), 750_000);
    assert_eq!(
        (w.cash(a), w.cash(b), w.cash(&w.root)),
        (100_200_000, 99_800_000, 0)
    );
}

// Check the deployed interface and exact contract errors independently of the REST API.
#[allow(clippy::too_many_arguments)] // The generated client mirrors all 11 arguments of AXIS trade.
mod abi {
    use super::*;
    #[allow(dead_code)]
    #[soroban_sdk::contractclient(name = "BookClient")]
    pub trait Book {
        fn subsidize(
            e: Env,
            sponsor: Address,
            selling: Address,
            buying: Address,
            amount: i128,
        ) -> Vec<u64>;
        fn order(e: Env, id: u128) -> Option<soroban_sdk::Map<Symbol, Val>>;
        fn freeze(e: Env, blocked: bool);
        fn requote(e: Env, selling: Address, buying: Address) -> Val;
        fn trade(
            e: Env,
            direction: u32,
            kind: u32,
            trader: Address,
            amount: i128,
            selling: Address,
            buying: Address,
            price: i128,
            orders: Vec<u128>,
            nonce: u64,
            expires: u64,
            approve: Option<Val>,
        ) -> (i128, i128, Option<u128>);
    }
}
use abi::BookClient;

fn open_book(w: &World, yes: &Address) -> Address {
    let e = &w.e;
    let beam = e.register(MockBeam, (&w.token,));
    let code = std::fs::read(std::env::var("AXIS_TEST_WASM").unwrap()).unwrap();
    let axis = Address::from_str(e, AXIS);
    e.register_at(
        &axis,
        code.as_slice(),
        (Address::generate(e), beam, 10_000i128),
    );
    BookClient::new(e, &axis).subsidize(&w.owner, yes, &w.token, &9000);
    axis
}

const HALF_PRICE: i128 = 5_000_000_000_000_000_000;

#[test]
#[ignore = "requires AXIS_TEST_WASM"]
fn axis_rounds_each_fill_before_aggregating_one_makers_payment() {
    let w = World::new();
    let e = &w.e;
    let v = w.ready();
    let axis = open_book(&w, &v.yes);
    let book = BookClient::new(e, &axis);
    let yes = TokenClient::new(e, &v.yes);
    let cash = TokenClient::new(e, &w.token);
    let (maker, taker) = (&w.owner, &w.other);
    StellarAssetClient::new(e, &w.token).mint(taker, &10_000_000);
    w.native().split(&w.mid, maker, maker, &500_000);
    yes.approve(maker, &axis, &500_000, &100);
    let price = 5_100_000_000_000_000_000i128;
    let post = |amount, nonce| {
        book.trade(
            &1,
            &1,
            maker,
            &amount,
            &v.yes,
            &w.token,
            &price,
            &Vec::new(e),
            &nonce,
            &T,
            &None,
        )
        .2
        .unwrap()
    };
    let first = post(250_001, 1);
    let second = post(249_999, 2);
    let ids = soroban_sdk::vec![e, first, second];
    let take = || {
        book.try_trade(
            &2, &3, taker, &500_000, &w.token, &v.yes, &price, &ids, &0, &0, &None,
        )
    };
    // At the nominal 0.51 price, each leg must round up separately.
    cash.approve(taker, &axis, &2_550_000, &100);
    assert!(take().is_err());
    assert_eq!(
        (yes.balance(maker), yes.allowance(maker, &axis)),
        (500_000, 500_000)
    );
    assert_eq!(
        (cash.balance(taker), cash.allowance(taker, &axis)),
        (10_000_000, 2_550_000)
    );
    assert!(book.order(&first).is_some() && book.order(&second).is_some());
    // An approval shared with another order exposes one extra base unit.
    cash.approve(taker, &axis, &2_550_010, &100);
    assert_eq!(take().unwrap().unwrap(), (2_550_001, 500_000, None));
    assert_eq!(cash.allowance(taker, &axis), 9);
    assert_eq!((yes.balance(maker), yes.balance(taker)), (0, 500_000));
    assert_eq!(w.cash(maker) + w.cash(taker) + w.cash(&w.root), 110_000_000);
    assert_eq!((w.cash(&axis), yes.balance(&axis)), (0, 0));
}

#[test]
#[ignore = "requires AXIS_TEST_WASM"]
fn axis_skips_an_unfunded_maker_and_takes_only_the_backed_partial_fill() {
    for failure in ["balance", "allowance", "expiry"] {
        let w = World::new();
        let e = &w.e;
        let v = w.ready();
        let axis = open_book(&w, &v.yes);
        let book = BookClient::new(e, &axis);
        let yes = TokenClient::new(e, &v.yes);
        let cash = TokenClient::new(e, &w.token);
        let (a, b) = (&w.owner, &w.other);
        let taker = Address::generate(e);
        StellarAssetClient::new(e, &w.token).mint(&taker, &10_000_000);
        cash.approve(&taker, &axis, &10_000_000, &100);
        let post = |who: &Address, until: u32| {
            w.native().split(&w.mid, a, who, &500_000);
            yes.approve(who, &axis, &500_000, &until);
            book.trade(
                &1,
                &1,
                who,
                &500_000,
                &v.yes,
                &w.token,
                &HALF_PRICE,
                &Vec::new(e),
                &1,
                &T,
                &None,
            )
            .2
            .unwrap()
        };
        let first = post(a, 10);
        let second = post(b, 100);
        e.ledger().set_sequence_number(10);
        assert_eq!(yes.allowance(a, &axis), 500_000);
        match failure {
            "balance" => yes.transfer(a, Address::generate(e), &500_000),
            "allowance" => yes.approve(a, &axis, &0, &0),
            _ => e.ledger().set_sequence_number(11),
        }
        let before = (yes.balance(a), yes.allowance(a, &axis), w.cash(a));
        let ids = soroban_sdk::vec![e, first, second];
        let take = |kind, amount| {
            book.try_trade(
                &2,
                &kind,
                &taker,
                &amount,
                &w.token,
                &v.yes,
                &HALF_PRICE,
                &ids,
                &0,
                &0,
                &None,
            )
        };
        // FOK cannot complete. The subsequent IOC can still reach the second maker.
        assert_eq!(
            take(3, 1_000_000).unwrap_err().unwrap(),
            soroban_sdk::Error::from_contract_error(709)
        );
        assert_eq!(w.cash(&taker), 10_000_000);
        assert_eq!(yes.balance(b), 500_000);
        assert!(book.order(&second).is_some());
        assert_eq!(
            take(2, 750_000).unwrap().unwrap(),
            (2_500_000, 500_000, None)
        );
        assert_eq!(e.auths().len(), 1);
        assert_eq!(e.auths()[0].0, taker);
        assert_eq!((yes.balance(a), yes.allowance(a, &axis), w.cash(a)), before);
        assert!(book.order(&first).is_some());
        assert!(book.order(&second).is_none());
        assert_eq!(
            (yes.balance(b), yes.allowance(b, &axis), w.cash(b)),
            (0, 0, 2_500_000)
        );
        assert_eq!((yes.balance(&taker), w.cash(&taker)), (500_000, 7_500_000));
        assert_eq!((yes.balance(&axis), w.cash(&axis)), (0, 0));
        assert_eq!(w.cash(&w.root), 10_000_000);
        assert_eq!(NativeClient::new(e, &v.yes).total_supply(), 1_000_000);
    }
}

#[test]
#[ignore = "requires AXIS_TEST_WASM"]
fn axis_freeze_order_expiration_and_price_cache_are_independent() {
    use soroban_sdk::testutils::storage::Persistent;
    let w = World::new();
    let e = &w.e;
    let v = w.ready();
    let axis = open_book(&w, &v.yes);
    let book = BookClient::new(e, &axis);
    let a = &w.owner;
    w.native().split(&w.mid, a, a, &1_000_000);
    TokenClient::new(e, &v.yes).approve(a, &axis, &1_000_000, &100);
    let limit = |expires| {
        book.try_trade(
            &1,
            &1,
            a,
            &500_000,
            &v.yes,
            &w.token,
            &HALF_PRICE,
            &Vec::new(e),
            &1,
            &expires,
            &None,
        )
    };
    let code = |expires| limit(expires).unwrap_err().unwrap();
    book.freeze(&true);
    assert_eq!(code(T), soroban_sdk::Error::from_contract_error(730));
    book.freeze(&false);
    assert_eq!(code(500), soroban_sdk::Error::from_contract_error(707));
    let first = limit(510).unwrap().unwrap().2.unwrap();
    e.ledger().set_timestamp(509);
    assert!(book.order(&first).is_some());
    e.ledger().set_timestamp(510);
    assert!(book.order(&first).is_none());
    // Logical expiry does not depend on the storage entry expiring.
    assert!(e.as_contract(&axis, || e.storage().persistent().get_ttl(&first)) > 0);
    // Direct calls to AXIS can outlive Eros T. The client applies its own bound.
    e.ledger().set_timestamp(259_700);
    limit(259_701).unwrap().unwrap();
    e.ledger().set_timestamp(259_701);
    assert_eq!(code(259_703), soroban_sdk::Error::from_contract_error(722));
    book.requote(&v.yes, &w.token);
    limit(259_703).unwrap().unwrap();
    assert_eq!(TokenClient::new(e, &v.yes).balance(a), 1_000_000);
    assert_eq!(w.cash(&w.root), 10_000_000);
}
