//! Venue journey and SR-02 using a seven-decimal Stellar asset.
use eros_interfaces::AssertionVenueClient;
use eros_venue::{Error, Venue, VenueClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env,
};

struct World {
    env: Env,
    token: Address,
    venue: Address,
    alice: Address,
    bob: Address,
    market: BytesN<32>,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(100);
        let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
        asset
            .issuer()
            .set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
        let token = asset.address();
        let args = (Address::generate(&env), &token, 1_000_000u64, 5000u32);
        let venue = if let Some(path) = std::env::var_os("EROS_TEST_WASM") {
            let wasm = std::fs::read(std::path::Path::new(&path).join("eros_venue.wasm")).unwrap();
            env.register(wasm.as_slice(), args)
        } else {
            env.register(Venue, args)
        };
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let asset = StellarAssetClient::new(&env, &token);
        for owner in [&alice, &bob] {
            asset.mint(owner, &100_000_000);
        }
        let market = BytesN::from_array(&env, &[3; 32]);
        Self {
            env,
            token,
            venue,
            alice,
            bob,
            market,
        }
    }
    fn client(&self) -> AssertionVenueClient<'_> {
        AssertionVenueClient::new(&self.env, &self.venue)
    }
    fn balance(&self, owner: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(owner)
    }
    fn post(&self) -> BytesN<32> {
        self.client().assert_outcome(
            &self.market,
            &self.alice,
            &0,
            &Bytes::from_slice(&self.env, b"YES"),
            &60,
            &2_000_001,
        )
    }
}

#[test]
fn undisputed_liveness_funding_and_replay() {
    let w = World::new();
    let v = w.client();
    let id = w.post();
    assert_eq!(w.balance(&w.alice), 79_999_990);
    assert_eq!(v.market_of(&id), w.market);
    assert!(v
        .try_assert_outcome(&w.market, &w.alice, &0, &Bytes::new(&w.env), &1, &2_000_001)
        .is_err());
    assert!(v
        .try_assert_outcome(&w.market, &w.bob, &0, &Bytes::new(&w.env), &1, &999_999)
        .is_err());
    assert!(!v.try_settle(&id));
    w.env.ledger().set_timestamp(160);
    assert!(v.try_dispute(&id, &w.bob).is_err());
    w.env.set_auths(&[]);
    assert!(v.try_settle(&id));
    assert!(!v.try_settle(&id));
    assert!(v.status_of(&id).truthful);
    assert_eq!(w.balance(&w.venue), 0);
    assert_eq!(w.balance(&w.alice), 100_000_000);
}

#[test]
fn dispute_needs_arbiter_and_burn_rounds_down_in_atoms() {
    let w = World::new();
    let v = w.client();
    let id = w.post();
    assert!(v.try_arbiter_resolve(&id, &false).is_err());
    v.dispute(&id, &w.bob);
    assert!(v.try_dispute(&id, &w.alice).is_err());
    assert_eq!(w.balance(&w.venue), 40_000_020);
    w.env.ledger().set_timestamp(500);
    assert!(!v.try_settle(&id));
    w.env.set_auths(&[]);
    assert!(v.try_arbiter_resolve(&id, &false).is_err());
    w.env.mock_all_auths();
    v.arbiter_resolve(&id, &false);
    assert!(v.try_arbiter_resolve(&id, &true).is_err());
    assert!(v.try_settle(&id));
    assert!(!v.status_of(&id).truthful);
    assert_eq!(w.balance(&w.venue), 0);
    assert_eq!(w.balance(&w.bob), 110_000_010);
    assert_eq!(w.balance(&w.alice), 79_999_990);
}

#[test]
fn a_frozen_winner_cannot_block_settlement_or_lose_the_payout() {
    let w = World::new();
    let v = w.client();
    let id = w.post();
    let asset = StellarAssetClient::new(&w.env, &w.token);
    asset.set_authorized(&w.alice, &false);
    w.env.ledger().set_timestamp(160);
    assert!(v.try_settle(&id));
    assert_eq!(v.status_of(&id).unpaid, 2_000_001);
    assert_eq!(w.balance(&w.venue), 20_000_010);
    assert!(v.try_claim_unpaid(&id).is_err());
    asset.set_authorized(&w.alice, &true);
    w.env.set_auths(&[]);
    assert!(v.try_claim_unpaid(&id).is_err());
    w.env.mock_all_auths();
    v.claim_unpaid(&id);
    assert_eq!(w.balance(&w.venue), 0);
    assert_eq!(w.balance(&w.alice), 100_000_000);
    assert_eq!(
        VenueClient::new(&w.env, &w.venue).try_claim_unpaid(&id),
        Err(Ok(Error::NothingHeld))
    );
}

#[test]
fn same_nonce_is_payer_scoped_and_only_a_signed_deposit_can_open_a_position() {
    let w = World::new();
    let v = w.client();
    let claim = Bytes::from_slice(&w.env, b"NO");
    let one = w.post();
    let two = v.assert_outcome(&w.market, &w.bob, &0, &claim, &60, &1_000_000);
    assert_ne!(one, two);
    assert_eq!(v.claim_of(&two), claim);
    assert_eq!(
        v.status_of(&two).claim_hash,
        w.env.crypto().keccak256(&claim).to_bytes()
    );
    w.env.set_auths(&[]);
    assert!(v.try_dispute(&two, &w.alice).is_err());
    assert!(v
        .try_assert_outcome(&w.market, &w.bob, &1, &claim, &60, &1_000_000)
        .is_err());
    assert_eq!(w.balance(&w.venue), 30_000_010);
    w.env.ledger().set_timestamp(160);
    assert!(v.try_settle(&one));
    assert!(v.try_settle(&two));
    assert_eq!(w.balance(&w.venue), 0);
}

#[test]
fn reading_a_long_claim_renews_both_claim_and_assertion_ttl() {
    use soroban_sdk::{
        symbol_short,
        testutils::storage::{Instance, Persistent},
    };
    let w = World::new();
    let env = &w.env;
    let v = w.client();
    let claim = Bytes::from_slice(env, &[b'x'; 32_768]);
    let aid = v.assert_outcome(&w.market, &w.alice, &0, &claim, &60, &1_000_000);
    let ttl = || {
        env.as_contract(&w.venue, || {
            let p = env.storage().persistent();
            (
                p.get_ttl(&aid),
                p.get_ttl(&(symbol_short!("claim"), &aid)),
                env.storage().instance().get_ttl(),
            )
        })
    };
    let initial = ttl();
    assert!(initial.0 > env.ledger().get().min_persistent_entry_ttl);
    assert_eq!(initial.0, initial.1);
    assert_eq!(initial.0, initial.2);
    let later = env
        .ledger()
        .sequence()
        .checked_add(initial.0 / 2)
        .unwrap()
        .checked_add(1)
        .unwrap();
    env.ledger().set_sequence_number(later);
    assert!(ttl().0 < initial.0 / 2);
    assert_eq!(v.claim_of(&aid), claim);
    assert_eq!(ttl(), initial);
}

// A deposit token that calls back before the venue has written its assertion.
// The guard keeps this a single attempt even on a host permitting reentry.
mod callback {
    use super::*;
    use soroban_sdk::{contract, contractimpl, symbol_short};

    #[contract]
    pub struct Deposit;

    #[contractimpl]
    impl Deposit {
        pub fn decimals() -> u32 {
            7
        }
        pub fn balance(env: Env, id: Address) -> i128 {
            env.storage().instance().get(&id).unwrap_or(0)
        }
        pub fn arm(env: Env, market: BytesN<32>) {
            env.storage()
                .instance()
                .set(&symbol_short!("callback"), &market);
        }
        pub fn transfer(env: Env, from: Address, to: Address, amount: i128) {
            let s = env.storage().instance();
            let key = symbol_short!("callback");
            if let Some(market) = s.get::<_, BytesN<32>>(&key) {
                s.remove(&key);
                AssertionVenueClient::new(&env, &to).assert_outcome(
                    &market,
                    &from,
                    &0,
                    &Bytes::from_slice(&env, b"NO"),
                    &60,
                    &1_000_000,
                );
            }
            s.set(
                &to,
                &(Self::balance(env.clone(), to.clone())
                    .checked_add(amount)
                    .unwrap()),
            );
        }
    }
}

#[test]
#[ignore = "requires THOLOS_TEST_WASM and optimized EROS_TEST_WASM"]
fn deposit_callback_cannot_reenter_or_consume_an_upstream_id() {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(100);
    let network = e
        .crypto()
        .sha256(&Bytes::from_slice(&e, b"Test SDF Network ; September 2015"));
    e.ledger().set_network_id(network.to_array());
    let token = e.register(callback::Deposit, ());
    let deposit = callback::DepositClient::new(&e, &token);
    let wasm = std::fs::read(
        std::path::Path::new(&std::env::var_os("EROS_TEST_WASM").unwrap()).join("eros_venue.wasm"),
    )
    .unwrap();
    let venue = e.register(
        wasm.as_slice(),
        (Address::generate(&e), &token, 1_000_000u64, 5000u32),
    );
    let v = VenueClient::new(&e, &venue);
    let upstream = std::fs::read(std::env::var("THOLOS_TEST_WASM").unwrap()).unwrap();
    let hash = e.deployer().upload_contract_wasm(upstream.as_slice());
    let voters = soroban_sdk::vec![
        &e,
        Address::generate(&e),
        Address::generate(&e),
        Address::generate(&e)
    ];
    let t = v.add_tholos_window(&hash, &60, &voters);
    let mid = BytesN::from_array(&e, &[7; 32]);
    let payer = Address::generate(&e);
    let claim = Bytes::from_slice(&e, b"YES");
    let post = |n| v.try_assert_outcome(&mid, &payer, &n, &claim, &60, &1_000_000);
    let first = post(1).unwrap().unwrap();
    let (contract, id) = v.tholos_case(&first).unwrap();
    assert_eq!(contract, t);
    assert_eq!(deposit.balance(&venue), 10_000_000);
    deposit.arm(&mid);
    assert!(post(0).is_err());
    assert_eq!(deposit.balance(&venue), 10_000_000);
    assert!(v.tholos_binding(&t, &id.checked_add(1).unwrap()).is_none());
    assert!(!v.status_of(&first).settled);
}
