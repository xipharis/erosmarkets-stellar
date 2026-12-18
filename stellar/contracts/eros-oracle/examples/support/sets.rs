//! Load the real outcome factory and exercise transferable complete sets
//! against either a spot market or an engine-backed market.
use crate::support::{bytes, Id, World, T};
use eros_oracle::OracleClient;
use soroban_sdk::{
    contractclient, token::TokenClient, Address, Env, Map, Symbol, TryFromVal, Val, U256,
};

type View = Map<Symbol, Val>;

/// Label the listing itself so a retrieved claim also identifies the rehearsal.
pub fn list_dummy(w: &World, n: u8, feed: bool) -> Id {
    let mut listing = w.listing(n, feed);
    listing.question = bytes(&w.e, b"[DUMMY] Is the synthetic value above two?");
    listing.rules = bytes(
        &w.e,
        b"Use only the synthetic fixture for this dummy market.",
    );
    w.o().create_market(&listing, &w.engine_args());
    listing.market_id
}

#[allow(dead_code)]
#[contractclient(name = "Sets")]
trait SetCalls {
    fn create_outcome_vault(env: Env, mid: Id, rules: Id, scheduled_t: u64, cap: u128) -> View;
    fn bind_market(env: Env, mid: Id) -> Address;
    fn view_issuance_open(env: Env, mid: Id) -> bool;
    fn split(env: Env, mid: Id, owner: Address, receiver: Address, atoms: u64);
    fn merge(env: Env, mid: Id, owner: Address, receiver: Address, atoms: u64);
    fn sync_resolution(env: Env, mid: Id) -> U256;
    fn redeem(env: Env, mid: Id, owner: Address, receiver: Address, yes: u64, no: u64) -> u64;
}

pub fn register(e: &Env, oracle: &Address, token: &Address) -> Address {
    let path = std::path::PathBuf::from(std::env::var_os("EROS_TEST_WASM").unwrap());
    let code = std::fs::read(path.join("eros_native.wasm")).unwrap();
    let gov = OracleClient::new(e, oracle).config().governance;
    e.register(
        code.as_slice(),
        ((Symbol::new(e, "Vault"), gov, oracle, token),),
    )
}

pub fn issue(w: &World, root: &Address, markets: [&Id; 3]) {
    let e = &w.e;
    let n = Sets::new(e, root);
    for mid in markets {
        let rules = w.o().market(mid).rules_hash;
        let vault = n.create_outcome_vault(mid, &rules, &T, &1_000_000);
        let cost = e.cost_estimate().resources();
        assert!(cost.instructions <= 400_000_000 && cost.mem_bytes <= 41_943_040);
        assert!(
            cost.write_entries <= 200
                && cost.write_bytes <= 132_096
                && cost.contract_events_size_bytes <= 16_384
        );
        let address =
            |key| Address::try_from_val(e, &vault.get(Symbol::new(e, key)).unwrap()).unwrap();
        let yes = address("yes");
        let no = address("no");
        assert!(!n.view_issuance_open(mid));
        e.set_auths(&[]);
        assert_eq!(n.bind_market(mid), w.market);
        assert!(n.view_issuance_open(mid));
        assert!(n.try_split(mid, &w.alice, &w.alice, &1).is_err());
        e.mock_all_auths();
        n.split(mid, &w.alice, &w.alice, &1_000_000);
        n.merge(mid, &w.alice, &w.alice, &200_000);
        let no = TokenClient::new(e, &no);
        no.transfer(&w.alice, &w.bob, &800_000);
        assert_eq!(no.balance(&w.bob), 800_000);
        assert_eq!(TokenClient::new(e, &yes).balance(&w.alice), 800_000);
        assert!(n.try_sync_resolution(mid).is_err());
    }
    assert_eq!(w.balance(root), 24_000_000);
}

pub fn redeem(w: &World, root: &Address, [yes, no, void]: [&Id; 3]) {
    let n = Sets::new(&w.e, root);
    for (mid, price, long, short) in [
        (yes, 1_000_000_000_000_000_000, 800_000, 0),
        (no, 0, 0, 800_000),
        (void, 500_000_000_000_000_000, 400_000, 400_000),
    ] {
        w.e.set_auths(&[]);
        assert!(!n.view_issuance_open(mid));
        let expected = U256::from_u128(&w.e, price);
        assert_eq!(n.sync_resolution(mid), expected);
        assert_eq!(n.sync_resolution(mid), expected);
        assert!(n.try_redeem(mid, &w.alice, &w.alice, &800_000, &0).is_err());
        w.e.mock_all_auths();
        for (user, y, n_lots, amount) in [(&w.alice, 800_000, 0, long), (&w.bob, 0, 800_000, short)]
        {
            let before = w.balance(user);
            assert_eq!(n.redeem(mid, user, user, &y, &n_lots), amount);
            assert_eq!(
                w.balance(user).checked_sub(before),
                i128::from(amount).checked_mul(10)
            );
            assert!(n.try_redeem(mid, user, user, &y, &n_lots).is_err());
        }
    }
    assert_eq!(w.balance(root), 0);
    w.e.set_auths(&[]);
    println!(
        "Confirmed three bound vaults, six transferable YES/NO tokens and six exact redemptions"
    );
}
