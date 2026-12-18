extern crate std;

use super::*;
use eros_interfaces::{EngineListing, OutcomeBinding, OutcomeState, ResolvableMarketClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, IssuerFlags, Ledger as _},
    token::StellarAssetClient,
    U256,
};

#[contract]
struct Fixture;

#[contractimpl]
impl Fixture {
    pub fn set_binding(env: Env, b: OutcomeBinding) {
        env.storage().instance().set(&symbol_short!("binding"), &b);
    }
    pub fn outcome_binding(env: Env, market_id: BytesN<32>) -> OutcomeBinding {
        let b: OutcomeBinding = env
            .storage()
            .instance()
            .get(&symbol_short!("binding"))
            .unwrap();
        assert_eq!(b.market_id, market_id);
        b
    }
    pub fn set_state(env: Env, state: OutcomeState) {
        env.storage()
            .instance()
            .set(&symbol_short!("state"), &state);
    }
    pub fn outcome_state(env: Env, _market_id: BytesN<32>) -> OutcomeState {
        env.storage()
            .instance()
            .get(&symbol_short!("state"))
            .unwrap()
    }
}

const T: u64 = 10_000;
struct World {
    e: Env,
    root: Address,
    oracle: Address,
    token: Address,
    owner: Address,
    other: Address,
    listing: EngineListing,
    mid: Id,
}

impl World {
    fn new() -> Self {
        let e = Env::default();
        e.mock_all_auths();
        e.ledger().set_timestamp(500);
        let a = || Address::generate(&e);
        let issuer = e.register_stellar_asset_contract_v2(a());
        issuer.issuer().set_flag(IssuerFlags::RevocableFlag);
        let token = issuer.address();
        let (owner, other, governance) = (a(), a(), a());
        StellarAssetClient::new(&e, &token).mint(&owner, &100_000_000);
        let oracle = e.register(Fixture, ());
        let init = Init::Vault(governance.clone(), oracle.clone(), token.clone());
        let root = if let Some(dir) = std::env::var_os("EROS_TEST_WASM") {
            let bytes = std::fs::read(std::path::Path::new(&dir).join("eros_native.wasm")).unwrap();
            e.register(bytes.as_slice(), (init,))
        } else {
            e.register(Native, (init,))
        };
        let id = |n: u8| Id::from_array(&e, &[n; 32]);
        let mid = id(10);
        let u = |n| U256::from_u128(&e, n);
        let listing = EngineListing {
            market_id: mid.clone(),
            token: token.clone(),
            registry: oracle.clone(),
            resolution_authority: oracle.clone(),
            monitor: a(),
            governance,
            source_hash: id(1),
            rules_hash: id(2),
            index_source_id: id(3),
            index_signer: id(4),
            index_rules_hash: id(5),
            scheduled_t: T,
            listed_at: 500,
            capture_grace_secs: 3600,
            void_secs: 604_800,
            min_order_lots: 0,
            max_order_lots: 0,
            max_liq_lots_per_ledger: 0,
            fallback_price_wad: u(HALF),
            deployment_cap_x: u(0),
            depth_n_lots: u(0),
            max_spread_wad: u(0),
            bootstrap_band_wad: u(0),
            max_traders: 0,
            fallback_listed: true,
            template: 0,
            funding_enabled: false,
        };
        Self {
            e,
            root,
            oracle,
            token,
            owner,
            other,
            listing,
            mid,
        }
    }

    fn native(&self) -> NativeClient<'_> {
        NativeClient::new(&self.e, &self.root)
    }
    fn market(&self) -> ResolvableMarketClient<'_> {
        ResolvableMarketClient::new(&self.e, &self.root)
    }
    fn registry(&self) -> FixtureClient<'_> {
        FixtureClient::new(&self.e, &self.oracle)
    }
    fn cash(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.token).balance(who)
    }
    fn listing_hash(&self) -> Id {
        self.market().listing_hash(&self.listing)
    }
    fn binding(&self) -> OutcomeBinding {
        OutcomeBinding {
            market_id: self.mid.clone(),
            target: self.root.clone(),
            token: self.token.clone(),
            rules_hash: self.listing.rules_hash.clone(),
            scheduled_t: T,
            listing_hash: self.listing_hash(),
        }
    }
    fn vault(&self) -> OutcomeVault {
        self.native()
            .create_outcome_vault(&self.mid, &self.listing.rules_hash, &T, &1_000_000)
    }
    fn ready(&self) -> OutcomeVault {
        let v = self.vault();
        self.market()
            .create_market(&self.listing, &self.listing_hash());
        self.registry().set_binding(&self.binding());
        assert_eq!(self.native().bind_market(&self.mid), self.root);
        v
    }
}

#[test]
fn rejected_listings_leave_the_id_free_at_the_exact_capture_deadline() {
    let w = World::new();
    let m = w.market();
    let n = w.native();
    let zero = Id::from_array(&w.e, &[0; 32]);
    let mut listing = w.listing.clone();
    listing.void_secs = T
        .checked_sub(listing.listed_at)
        .unwrap()
        .checked_add(listing.capture_grace_secs)
        .unwrap();
    for bad in [
        EngineListing {
            registry: w.other.clone(),
            ..listing.clone()
        },
        EngineListing {
            resolution_authority: w.other.clone(),
            ..listing.clone()
        },
        EngineListing {
            market_id: zero.clone(),
            ..listing.clone()
        },
        EngineListing {
            fallback_listed: false,
            ..listing.clone()
        },
        EngineListing {
            void_secs: listing.void_secs.checked_sub(1).unwrap(),
            ..listing.clone()
        },
    ] {
        assert!(m.try_create_market(&bad, &m.listing_hash(&bad)).is_err());
        assert!(matches!(
            n.try_spot(&bad.market_id),
            Err(Ok(Error::NotListed))
        ));
    }
    let rules = &listing.rules_hash;
    let mid = &w.mid;
    for (id, hash, time) in [(mid, &zero, T), (&zero, rules, T), (mid, rules, 500)] {
        assert!(matches!(
            n.try_create_outcome_vault(id, hash, &time, &10),
            Err(Ok(Error::BadConfig))
        ));
    }
    m.create_market(&listing, &m.listing_hash(&listing));
    assert_eq!(n.spot(mid).listing_hash, m.listing_hash(&listing));
    assert_eq!(w.vault().market_id, *mid);
}

#[test]
fn registry_checks_halt_and_finality() {
    let w = World::new();
    let m = w.market();
    let n = w.native();
    let mid = &w.mid;
    assert!(!m.monitor_restricted(mid));
    let hash = w.listing_hash();
    let mut bad = w.listing.clone();
    bad.token = Address::generate(&w.e);
    assert!(m.try_create_market(&bad, &m.listing_hash(&bad)).is_err());
    bad = w.listing.clone();
    bad.fallback_price_wad = U256::from_u32(&w.e, 0);
    assert!(m.try_create_market(&bad, &m.listing_hash(&bad)).is_err());
    assert!(m.try_create_market(&w.listing, mid).is_err());
    w.e.set_auths(&[]);
    assert!(m.try_create_market(&w.listing, &hash).is_err());
    assert!(n.try_create_outcome_vault(mid, &hash, &T, &10).is_err());
    w.e.mock_all_auths();
    m.create_market(&w.listing, &hash);
    assert!(m.try_create_market(&w.listing, &hash).is_err());
    assert!(!m.monitor_restricted(mid));
    w.e.set_auths(&[]);
    assert!(m.try_halt(mid).is_err());
    assert!(m.try_settle_invalid(mid).is_err());
    assert_eq!(
        n.try_materialize_scheduled_halt(mid),
        Err(Ok(Error::ScheduledHaltNotYet))
    );
    w.e.ledger().set_timestamp(T + 41);
    let h = n.materialize_scheduled_halt(mid);
    assert_eq!((h.economic_halt_at, h.oi_halt_lots), (T, 0));
    let s = n.spot(mid);
    assert_eq!(s.halt_recorded_at, T + 41);
    let mut packed = soroban_sdk::Bytes::from_array(&w.e, &mid.to_array());
    packed.extend_from_slice(&[0; 24]);
    packed.extend_from_slice(&T.to_be_bytes());
    assert_eq!(s.snapshot_id, w.e.crypto().keccak256(&packed).to_bytes());
    w.e.ledger().set_timestamp(T + 100);
    w.e.mock_all_auths();
    assert_eq!(m.halt(mid), h);
    assert_eq!(n.spot(mid).halt_recorded_at, T + 41);
    assert!(m.try_settle(mid, &2).is_err());
    assert!(m.settle(mid, &1));
    assert!(!m.settle(mid, &1));
    assert!(m.try_settle(mid, &0).is_err());
    assert!(m.try_settle_invalid(mid).is_err());
}

#[test]
fn binding_is_unique_and_checks_registry_fields_and_listing_hash() {
    let w = World::new();
    let n = w.native();
    let mid = &w.mid;
    let rules = &w.listing.rules_hash;
    for cap in [0, 1_000_000_000_000_000_000_000_000_000_001] {
        assert!(matches!(
            n.try_create_outcome_vault(mid, rules, &T, &cap),
            Err(Ok(Error::BadConfig))
        ));
    }
    let v = w.vault();
    assert_ne!(v.yes, v.no);
    assert!(!n.view_issuance_open(mid));
    assert_eq!(n.try_sync_resolution(mid), Err(Ok(Error::NotBound)));
    assert!(matches!(
        n.try_create_outcome_vault(mid, rules, &T, &5),
        Err(Ok(Error::VaultExists))
    ));
    assert_eq!(
        n.try_split(mid, &w.owner, &w.owner, &1),
        Err(Ok(Error::IssuanceClosed))
    );
    w.market().create_market(&w.listing, &w.listing_hash());
    for bad in [
        OutcomeBinding {
            scheduled_t: T + 1,
            ..w.binding()
        },
        OutcomeBinding {
            rules_hash: mid.clone(),
            ..w.binding()
        },
        OutcomeBinding {
            token: w.other.clone(),
            ..w.binding()
        },
        OutcomeBinding {
            listing_hash: mid.clone(),
            ..w.binding()
        },
    ] {
        w.registry().set_binding(&bad);
        assert_eq!(n.try_bind_market(mid), Err(Ok(Error::BindingMismatch)));
    }
    w.registry().set_binding(&w.binding());
    w.e.set_auths(&[]);
    assert_eq!(n.bind_market(mid), w.root);
    assert_eq!(n.try_bind_market(mid), Err(Ok(Error::AlreadyBound)));
    assert!(n.view_issuance_open(mid));
    assert_eq!(
        n.try_sync_resolution(mid),
        Err(Ok(Error::FinalityNotAccepted))
    );
    assert!(n.try_split(mid, &w.owner, &w.other, &1_000).is_err());
    assert!(NativeClient::new(&w.e, &v.yes)
        .try_mint(&w.owner, &5)
        .is_err());
    assert!(NativeClient::new(&w.e, &v.no).try_config().is_err());
    assert!(n.try_token_info().is_err());
}

#[test]
fn delegated_transfer_and_burn_restore_allowance_if_owner_cannot_pay() {
    let w = World::new();
    let v = w.ready();
    let (owner, spender) = (&w.owner, &w.other);
    w.native().split(&w.mid, owner, owner, &10);
    for id in [&v.yes, &v.no] {
        let token = TokenClient::new(&w.e, id);
        token.approve(owner, spender, &20, &100);
        assert!(token
            .try_transfer_from(spender, owner, spender, &11)
            .is_err());
        assert_eq!(token.allowance(owner, spender), 20);
        assert!(token.try_burn_from(spender, owner, &11).is_err());
        assert_eq!(token.allowance(owner, spender), 20);
        assert_eq!((token.balance(owner), token.balance(spender)), (10, 0));
        token.transfer_from(spender, owner, spender, &10);
        assert_eq!(token.allowance(owner, spender), 10);
        assert_eq!((token.balance(owner), token.balance(spender)), (0, 10));
        assert_eq!(NativeClient::new(&w.e, id).total_supply(), 10);
    }
    assert_eq!(w.cash(&w.root), 100);
}

#[test]
fn token_allowances_are_inclusive_and_transfers_cannot_change_supply() {
    let w = World::new();
    let v = w.ready();
    let e = &w.e;
    let (a, b) = (&w.owner, &w.other);
    let n = w.native();
    n.split(&w.mid, a, a, &100);
    let yes = TokenClient::new(e, &v.yes);
    let no = TokenClient::new(e, &v.no);
    let issuer = NativeClient::new(e, &v.yes);
    assert_eq!(issuer.token_info().issuer, w.root);
    assert_eq!(issuer.token_info().market_id, w.mid);
    assert_eq!(yes.decimals(), 6);
    assert_eq!(no.symbol(), soroban_sdk::String::from_str(e, "NO"));
    assert!(yes.try_transfer(a, b, &-1).is_err());
    yes.transfer(a, a, &60);
    assert_eq!(yes.balance(a), 100);
    yes.approve(a, b, &45, &40);
    e.ledger().set_sequence_number(40);
    assert_eq!(yes.allowance(a, b), 45);
    yes.transfer_from(b, a, b, &30);
    assert!(yes.try_burn_from(b, a, &16).is_err());
    assert_eq!(yes.allowance(a, b), 15);
    assert_eq!(issuer.total_supply(), 100);
    assert_eq!(
        (yes.balance(a), yes.balance(b), no.balance(a)),
        (70, 30, 100)
    );
    e.ledger().set_sequence_number(41);
    assert_eq!(yes.allowance(a, b), 0);
    assert!(yes.try_transfer_from(b, a, b, &1).is_err());
    assert!(yes.try_approve(a, b, &5, &40).is_err());
    yes.approve(a, b, &0, &40);
    e.set_auths(&[]);
    assert!(yes.try_transfer(a, b, &1).is_err());
    assert!(yes.try_approve(a, b, &1, &50).is_err());
    assert!(yes.try_burn(a, &1).is_err());
    assert!(n.try_merge(&w.mid, a, b, &1).is_err());
    assert_eq!(issuer.total_supply(), 100);
}

#[test]
fn failed_merges_preserve_both_supplies_and_can_be_retried() {
    let w = World::new();
    let n = w.native();
    let (mid, a, b) = (&w.mid, &w.owner, &w.other);
    let v = w.ready();
    n.split(mid, a, a, &100);
    let check = || {
        for id in [&v.yes, &v.no] {
            assert_eq!(TokenClient::new(&w.e, id).balance(a), 100);
            assert_eq!(NativeClient::new(&w.e, id).total_supply(), 100);
        }
        assert_eq!(n.vault(mid).outstanding_sets, 100);
        assert_eq!(w.cash(&w.root), 1_000);
        assert_eq!(w.cash(b), 0);
    };
    assert_eq!(n.try_merge(mid, a, b, &0), Err(Ok(Error::ZeroAmount)));
    assert_eq!(n.try_redeem(mid, a, b, &0, &0), Err(Ok(Error::ZeroAmount)));
    assert_eq!(
        n.try_merge(mid, a, &w.root, &100),
        Err(Ok(Error::BadRecipient))
    );
    check();
    let asset = StellarAssetClient::new(&w.e, &w.token);
    asset.set_authorized(b, &false);
    assert!(n.try_merge(mid, a, b, &100).is_err());
    check();
    asset.set_authorized(b, &true);
    n.merge(mid, a, b, &100);
    assert_eq!(n.vault(mid).outstanding_sets, 0);
    assert_eq!(w.cash(&w.root), 0);
    assert_eq!(w.cash(b), 1_000);
    assert_eq!(w.cash(a), 99_999_000);
}

#[test]
fn split_merge_cap_and_redemption_roll_back_unpaid_burns() {
    let w = World::new();
    let v = w.ready();
    let mid = &w.mid;
    let n = w.native();
    let (a, b) = (&w.owner, &w.other);
    let yes = TokenClient::new(&w.e, &v.yes);
    let no = TokenClient::new(&w.e, &v.no);
    let asset = StellarAssetClient::new(&w.e, &w.token);
    assert_eq!(n.try_split(mid, a, b, &0), Err(Ok(Error::ZeroAmount)));
    n.split(mid, a, b, &1_000_000);
    assert_eq!(w.cash(&w.root), 10_000_000);
    assert_eq!(n.try_split(mid, a, b, &1), Err(Ok(Error::CapExceeded)));
    no.transfer(b, a, &1);
    assert!(n.try_merge(mid, b, a, &1_000_000).is_err());
    assert_eq!(yes.balance(b), 1_000_000);
    no.transfer(a, b, &1);
    n.merge(mid, b, a, &400_000);
    n.split(mid, a, b, &400_000);
    w.e.ledger().set_timestamp(T);
    assert!(!n.view_issuance_open(mid));
    assert_eq!(n.try_split(mid, a, b, &1), Err(Ok(Error::IssuanceClosed)));
    n.merge(mid, b, a, &100_000);
    assert_eq!(n.vault(mid).outstanding_sets, 900_000);
    assert_eq!(n.try_redeem(mid, b, a, &1, &0), Err(Ok(Error::NotResolved)));
    assert!(w.market().settle(mid, &1));
    assert_eq!(n.sync_resolution(mid), U256::from_u128(&w.e, WAD));
    assert_eq!(n.try_merge(mid, b, a, &1), Err(Ok(Error::Resolved)));
    asset.set_authorized(a, &false);
    assert!(n.try_redeem(mid, b, a, &900_000, &900_000).is_err());
    assert_eq!((yes.balance(b), no.balance(b)), (900_000, 900_000));
    assert_eq!(n.vault(mid).total_redeemed_atoms, 0);
    assert_eq!(w.cash(&w.root), 9_000_000);
    asset.set_authorized(a, &true);
    assert_eq!(n.redeem(mid, b, a, &900_000, &900_000), 900_000);
    assert!(n.try_redeem(mid, b, a, &1, &0).is_err());
    assert_eq!(w.cash(&w.root), 0);
    assert_eq!(w.cash(a), 100_000_000);
    assert_eq!(n.vault(mid).total_redeemed_atoms, 900_000);
    assert_eq!(NativeClient::new(&w.e, &v.yes).total_supply(), 0);
    assert_eq!(NativeClient::new(&w.e, &v.no).total_supply(), 0);
}

#[test]
fn invalid_redeems_one_floor_after_summing_both_sides() {
    let w = World::new();
    let v = w.ready();
    let n = w.native();
    let (mid, a, b) = (&w.mid, &w.owner, &w.other);
    let u = |n| U256::from_u128(&w.e, n);
    n.split(mid, a, a, &11);
    TokenClient::new(&w.e, &v.yes).transfer(a, b, &3);
    w.e.ledger().set_timestamp(T);
    assert!(w.market().settle_invalid(mid));
    assert!(!w.market().settle_invalid(mid));
    assert!(w.market().try_settle(mid, &1).is_err());
    assert_eq!(n.sync_resolution(mid), u(HALF));
    assert_eq!(n.sync_resolution(mid), u(HALF));
    assert_eq!(n.view_redeem_value(mid, &u(3), &u(1)), u(2));
    assert_eq!(n.view_redeem_value(mid, &u(3), &u(0)), u(1));
    assert_eq!(n.redeem(mid, a, a, &8, &11), 9);
    assert_eq!(n.redeem(mid, b, b, &3, &0), 1);
    assert_eq!(w.cash(&w.root), 10); // One atom of rounding residue stays in custody.
    assert_eq!(n.vault(mid).total_redeemed_atoms, 10);
}

#[test]
fn a_missing_source_or_inconsistent_verdict_cannot_unlock_set_backing() {
    let w = World::new();
    let n = w.native();
    let mid = &w.mid;
    let v = w.vault();
    assert_eq!(
        n.try_merge(mid, &w.owner, &w.owner, &1),
        Err(Ok(Error::NotBound))
    );
    // The asset contract exists but does not implement OutcomeSource.
    w.registry().set_binding(&OutcomeBinding {
        target: w.token.clone(),
        ..w.binding()
    });
    assert!(n.try_bind_market(mid).is_err());
    assert_eq!(n.vault(mid).target, None);
    let target = w.e.register(Fixture, ());
    let engine = FixtureClient::new(&w.e, &target);
    let set = |halted, final_outcome| {
        engine.set_state(&OutcomeState {
            halted,
            final_outcome,
            invalid_price_wad: None,
            snapshot_id: mid.clone(),
        })
    };
    set(false, 0);
    w.registry().set_binding(&OutcomeBinding {
        target: target.clone(),
        ..w.binding()
    });
    assert_eq!(n.bind_market(mid), target);
    n.split(mid, &w.owner, &w.other, &50);
    for (halted, outcome) in [(false, 1), (false, 2), (true, 4)] {
        set(halted, outcome);
        assert_eq!(
            n.try_sync_resolution(mid),
            Err(Ok(Error::FinalityNotAccepted))
        );
        assert!(!n.vault(mid).resolved);
        assert_eq!(
            n.try_redeem(mid, &w.other, &w.other, &0, &50),
            Err(Ok(Error::NotResolved))
        );
        assert_eq!(TokenClient::new(&w.e, &v.no).balance(&w.other), 50);
        assert_eq!(w.cash(&w.root), 500);
    }
    set(true, 1);
    assert_eq!(n.sync_resolution(mid), U256::from_u32(&w.e, 0));
    assert_eq!(n.redeem(mid, &w.other, &w.other, &0, &50), 50);
    assert_eq!(w.cash(&w.root), 0);
    assert_eq!(w.cash(&w.other), 500);
}

#[test]
fn leveraged_binding_halts_before_t_and_waits_for_invalid_price() {
    let w = World::new();
    let n = w.native();
    let mid = &w.mid;
    let _ = w.vault();
    let target = w.e.register(Fixture, ());
    let engine = FixtureClient::new(&w.e, &target);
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
    n.split(mid, &w.owner, &w.owner, &10);
    state.halted = true;
    state.final_outcome = 3;
    engine.set_state(&state);
    assert!(!n.view_issuance_open(mid));
    assert_eq!(
        n.try_sync_resolution(mid),
        Err(Ok(Error::InvalidPricePending))
    );
    let u = |n| U256::from_u128(&w.e, n);
    state.invalid_price_wad = Some(u(WAD + 1));
    engine.set_state(&state);
    assert_eq!(
        n.try_sync_resolution(mid),
        Err(Ok(Error::BadSettlementPrice))
    );
    state.invalid_price_wad = Some(u(WAD / 4));
    engine.set_state(&state);
    assert_eq!(n.sync_resolution(mid), u(WAD / 4));
    state.final_outcome = 2;
    engine.set_state(&state);
    assert_eq!(n.sync_resolution(mid), u(WAD / 4));
    assert_eq!(n.redeem(mid, &w.owner, &w.owner, &8, &4), 5);
    assert_eq!(n.redeem(mid, &w.owner, &w.owner, &2, &6), 5);
    assert_eq!(w.cash(&w.root), 0);
}

#[test]
fn vault_and_outcome_balances_renew_together_with_their_instances() {
    use soroban_sdk::testutils::storage::{Instance, Persistent};
    let w = World::new();
    let v = w.ready();
    let e = &w.e;
    let n = w.native();
    n.split(&w.mid, &w.owner, &w.owner, &100);
    let yes = TokenClient::new(e, &v.yes);
    let read = |a: &Address, k: Key| {
        e.as_contract(a, || {
            (
                e.storage().instance().get_ttl(),
                e.storage().persistent().get_ttl(&k),
            )
        })
    };
    let ttls = || {
        [
            read(&w.root, Key::Vault(w.mid.clone())),
            read(&w.root, Key::Spot(w.mid.clone())),
            read(&v.yes, Key::Balance(w.owner.clone())),
        ]
    };
    let before = ttls();
    let n_ledgers = before[0].0;
    assert!(n_ledgers > e.ledger().get().min_persistent_entry_ttl);
    assert_eq!(before, [(n_ledgers, n_ledgers); 3]);
    e.ledger().set_sequence_number(
        e.ledger()
            .sequence()
            .checked_add(n_ledgers / 2)
            .unwrap()
            .checked_add(1)
            .unwrap(),
    );
    assert!(ttls()
        .iter()
        .all(|(i, p)| *i < n_ledgers / 2 && *p < n_ledgers / 2));
    assert!(n.view_issuance_open(&w.mid));
    assert_eq!(yes.balance(&w.owner), 100);
    assert_eq!(ttls(), before);
}

#[test]
fn split_and_merge_require_the_exact_nested_authorizations() {
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    let w = World::new();
    let v = w.ready();
    let e = &w.e;
    let n = w.native();
    let owner = &w.owner;
    let args = (&w.mid, owner, owner, 123u64);
    let transfer = MockAuthInvoke {
        contract: &w.token,
        fn_name: "transfer",
        args: (owner, &w.root, 1230i128).into_val(e),
        sub_invokes: &[],
    };
    let authorize = |fn_name: &str, calls: &[MockAuthInvoke]| {
        e.mock_auths(&[MockAuth {
            address: owner,
            invoke: &MockAuthInvoke {
                contract: &w.root,
                fn_name,
                args: args.into_val(e),
                sub_invokes: calls,
            },
        }]);
    };
    authorize("split", &[]);
    assert!(n.try_split(&w.mid, owner, owner, &123).is_err());
    authorize("split", &[transfer]);
    n.split(&w.mid, owner, owner, &123);
    assert_eq!(w.cash(&w.root), 1230);
    let burns = [&v.yes, &v.no].map(|token| MockAuthInvoke {
        contract: token,
        fn_name: "burn",
        args: (owner, 123i128).into_val(e),
        sub_invokes: &[],
    });
    authorize("merge", &burns[..1]);
    assert!(n.try_merge(&w.mid, owner, owner, &123).is_err());
    assert_eq!(TokenClient::new(e, &v.yes).balance(owner), 123);
    authorize("merge", &burns);
    n.merge(&w.mid, owner, owner, &123);
    assert_eq!(w.cash(&w.root), 0);
}

mod axis;
mod solvency;
mod trading;
