use ed25519_dalek::{Signer, SigningKey};
use eros_interfaces::{AssertionVenueClient, EngineListing, HaltInfo, ResolvableMarket};
use eros_oracle::*;
use eros_venue::Venue;
use sha2::{Digest, Sha256};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, IssuerFlags, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{ContractId, Hash, ScAddress, ToXdr},
    Address, Bytes, BytesN, Env, Symbol, TryFromVal, Vec, U256,
};

pub const T: u64 = 101_000;
pub const VOID: u32 = 604_800;
pub const BOND: u64 = 1_372_876; // ceil(12,346 lots * 1,000 atoms * 1,112 / 10,000)
pub const CAP: u64 = 2_224_000;
pub const HOST: &[u8] = b"api.example-sports.com";
pub type Id = BytesN<32>;
pub fn id(e: &Env, n: u8) -> Id {
    BytesN::from_array(e, &[n; 32])
}
pub fn bytes(e: &Env, s: &[u8]) -> Bytes {
    Bytes::from_slice(e, s)
}
pub fn uri(e: &Env) -> Bytes {
    bytes(e, b"ipfs://evidence")
}

#[contract]
pub struct MarketMock;

#[contractimpl]
impl MarketMock {
    pub fn __constructor(env: Env, registry: Address) {
        env.storage()
            .instance()
            .set(&symbol_short!("registry"), &registry);
    }
    pub fn listed(env: Env, mid: BytesN<32>) -> EngineListing {
        env.storage().persistent().get(&mid).unwrap()
    }
    pub fn result(env: Env, mid: BytesN<32>) -> Option<u32> {
        env.storage()
            .persistent()
            .get(&(symbol_short!("result"), mid))
    }
    pub fn fail(env: Env, fail: bool) {
        env.storage().instance().set(&symbol_short!("fail"), &fail);
    }
    pub fn restrict(env: Env, restricted: bool) {
        env.storage()
            .instance()
            .set(&symbol_short!("restrict"), &restricted);
    }
    pub fn use_spot(env: Env) {
        env.storage().instance().set(&symbol_short!("spot"), &true);
    }
}

fn accept(e: &Env, mid: Id, y: u32) -> bool {
    let listing = MarketMock::listed(e.clone(), mid.clone());
    listing.resolution_authority.require_auth();
    assert!(!e
        .storage()
        .instance()
        .get::<_, bool>(&symbol_short!("fail"))
        .unwrap_or(false));
    if let Some(prev) = MarketMock::result(e.clone(), mid.clone()) {
        assert_eq!(prev, y);
        return false;
    }
    assert!(e.storage().persistent().has(&(symbol_short!("halt"), &mid)));
    e.storage()
        .persistent()
        .set(&(symbol_short!("result"), mid), &y);
    true
}

#[contractimpl]
impl ResolvableMarket for MarketMock {
    fn create_market(env: Env, listing: EngineListing, listing_hash: BytesN<32>) {
        let registry: Address = env
            .storage()
            .instance()
            .get(&symbol_short!("registry"))
            .unwrap();
        registry.require_auth();
        assert_eq!(registry, listing.registry);
        assert_eq!(registry, listing.resolution_authority);
        assert_eq!(
            listing_hash,
            Self::listing_hash(env.clone(), listing.clone())
        );
        assert!(!env.storage().persistent().has(&listing.market_id));
        env.storage().persistent().set(&listing.market_id, &listing);
    }
    fn listing_hash(env: Env, listing: EngineListing) -> BytesN<32> {
        env.crypto().sha256(&listing.to_xdr(&env)).to_bytes()
    }
    fn halt(env: Env, market_id: BytesN<32>) -> HaltInfo {
        let listing = Self::listed(env.clone(), market_id.clone());
        listing.resolution_authority.require_auth();
        let k = (symbol_short!("halt"), market_id);
        if let Some(h) = env.storage().persistent().get(&k) {
            return h;
        }
        let h = HaltInfo {
            halted: true,
            economic_halt_at: env.ledger().timestamp().min(listing.scheduled_t),
            oi_halt_lots: if env.storage().instance().has(&symbol_short!("spot")) {
                0
            } else {
                12_346
            },
        };
        env.storage().persistent().set(&k, &h);
        h
    }
    fn settle(env: Env, market_id: BytesN<32>, y: u32) -> bool {
        assert!(y < 2);
        accept(&env, market_id, y)
    }
    fn settle_invalid(env: Env, market_id: BytesN<32>) -> bool {
        accept(&env, market_id, 2)
    }
    fn monitor_restricted(env: Env, _market_id: BytesN<32>) -> bool {
        env.storage()
            .instance()
            .get(&symbol_short!("restrict"))
            .unwrap_or(false)
    }
}

pub fn globals() -> Globals {
    Globals {
        min_horizon_secs: 600,
        max_listing_horizon: 2_588_400,
        max_void_secs: VOID,
        l2_min_secs: 60,
        l2_max_secs: 3600,
        buffer_min_secs: 60,
        buffer_max_secs: 900,
        l1_timeout_min_secs: 120,
        l1_timeout_max_secs: 21_600,
        t_min_secs: 60,
        bond_bps_floor: 1112,
        high_conf_floor_bps: 5000,
        max_claim_bytes: 16384,
        dvm_round_secs: 300,
        dvm_max_rolls: 0,
        review_target_secs: 600,
        void_slack_secs: 600,
        retry_window_secs: 300,
        early_ttl_secs: 600,
        min_request_interval_secs: 60,
        heartbeat_max_age_secs: 900,
        delta_pmax_bps: 200,
        n_min: 150,
        review_limit_atoms: 1_668_000_000,
        proposer_reward_atoms: 100,
    }
}

pub fn public(e: &Env, k: &SigningKey) -> Id {
    BytesN::from_array(e, &k.verifying_key().to_bytes())
}

// Independent signer. Hash the actual XDR envelope with sha2, never a contract-returned digest.
pub fn sign<T: ToXdr>(
    e: &Env,
    oracle: &Address,
    purpose: &str,
    payload: T,
    keys: &[SigningKey],
) -> Vec<Signature> {
    let data = (
        symbol_short!("eros_v1"),
        Symbol::new(e, purpose),
        e.ledger().network_id(),
        oracle,
        payload.to_xdr(e),
    )
        .to_xdr(e);
    let digest = Sha256::digest(data.to_alloc_vec());
    let mut sigs = Vec::new(e);
    for k in keys {
        sigs.push_back(Signature {
            signer: public(e, k),
            signature: BytesN::from_array(e, &k.sign(&digest).to_bytes()),
        });
    }
    sigs
}

pub struct World {
    pub e: Env,
    pub oracle: Address,
    pub token: Address,
    pub market: Address,
    pub venue: Address,
    pub watchdog: Address,
    pub alice: Address,
    pub bob: Address,
    pub keys: [SigningKey; 3],
    pub reporter_keys: [SigningKey; 3],
    pub attestor: SigningKey,
}

impl World {
    pub fn new() -> Self {
        Self::with_market(|e, oracle, _| e.register(MarketMock, (oracle,)))
    }
    pub fn with_market(register: impl FnOnce(&Env, &Address, &Address) -> Address) -> Self {
        let e = Env::default();
        e.ledger().set_timestamp(1000);
        e.ledger()
            .set_network_id(Sha256::digest(b"Test SDF Network ; September 2015").into());
        e.mock_all_auths();
        let addr = || Address::generate(&e);
        let asset = e.register_stellar_asset_contract_v2(addr());
        asset.issuer().set_flag(IssuerFlags::RevocableFlag);
        let token = asset.address();
        let args = (addr(), &token, 1_000_000u64, 5000u32);
        let init = (addr(), addr(), &token, addr(), true);
        // A deterministic test address lets independent signers build the same domain.
        let contract_id = Sha256::digest(b"eros oracle interop test").into();
        let oracle_id =
            Address::try_from_val(&e, &ScAddress::Contract(ContractId(Hash(contract_id)))).unwrap();
        let (venue, oracle) = if let Some(path) = std::env::var_os("EROS_TEST_WASM") {
            let load = |file: &str| std::fs::read(std::path::Path::new(&path).join(file)).unwrap();
            (
                e.register(load("eros_venue.wasm").as_slice(), args),
                e.register_at(&oracle_id, load("eros_oracle.wasm").as_slice(), init),
            )
        } else {
            (
                e.register(Venue, args),
                e.register_at(&oracle_id, Oracle, init),
            )
        };
        let market = register(&e, &oracle, &token);
        let watchdog = addr();
        let alice = addr();
        let bob = addr();
        let ordered = |seeds: [u8; 3]| {
            let mut keys = seeds.map(|n| SigningKey::from_bytes(&[n; 32]));
            keys.sort_by_key(|k| k.verifying_key().to_bytes());
            keys
        };
        for who in [&alice, &bob] {
            StellarAssetClient::new(&e, &token).mint(who, &10_000_000_000);
        }
        let w = Self {
            e,
            oracle,
            token,
            market,
            venue,
            watchdog,
            alice,
            bob,
            keys: ordered([1, 2, 3]),
            reporter_keys: ordered([4, 5, 6]),
            attestor: SigningKey::from_bytes(&[7; 32]),
        };
        let o = w.o();
        o.set_globals(&globals());
        o.set_factory(&w.market);
        o.set_provider(&bytes(&w.e, HOST), &true);
        o.set_limits(&20_000_000, &1);
        o.deposit(&w.alice, &Ledger::Assertion, &100_000_000);
        o.deposit(&w.alice, &Ledger::Watchdog, &10_000_000);
        assert_eq!(w.cre_set(w.trust()), 1);
        o.activate_trust_set(&1);
        w
    }
    pub fn trust(&self) -> TrustSetInput {
        let e = &self.e;
        let keys = |ks: &[SigningKey]| Vec::from_iter(e, ks.iter().map(|k| public(e, k)));
        TrustSetInput {
            production: true,
            workflow_ids: vec![e, id(e, 10), id(e, 11)],
            reporters: keys(&self.reporter_keys),
            report_threshold: 2,
            runner_attestor: public(e, &self.attestor),
            committee: keys(&self.keys),
            threshold: 2,
            venue: self.venue.clone(),
            watchdog: self.watchdog.clone(),
        }
    }
    pub fn o(&self) -> OracleClient<'_> {
        OracleClient::new(&self.e, &self.oracle)
    }
    pub fn v(&self) -> AssertionVenueClient<'_> {
        AssertionVenueClient::new(&self.e, &self.venue)
    }
    pub fn engine(&self) -> MarketMockClient<'_> {
        MarketMockClient::new(&self.e, &self.market)
    }
    pub fn now(&self, t: u64) {
        self.e.ledger().set_timestamp(t);
    }
    pub fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.token).balance(who)
    }
    pub fn engine_args(&self) -> EngineListing {
        let e = &self.e;
        let x = Address::generate(e);
        let u = |n| U256::from_u128(e, n);
        EngineListing {
            market_id: id(e, 0),
            token: x.clone(),
            registry: x.clone(),
            resolution_authority: x.clone(),
            monitor: x,
            governance: self.o().config().governance,
            source_hash: id(e, 0),
            rules_hash: id(e, 0),
            index_source_id: id(e, 1),
            index_signer: public(e, &self.attestor),
            index_rules_hash: id(e, 2),
            scheduled_t: 0,
            listed_at: 0,
            capture_grace_secs: 0,
            void_secs: 0,
            min_order_lots: 1,
            max_order_lots: 100_000,
            max_liq_lots_per_ledger: 0,
            fallback_price_wad: u(0),
            deployment_cap_x: u(1),
            depth_n_lots: u(100),
            max_spread_wad: u(100_000_000_000_000_000),
            bootstrap_band_wad: u(50_000_000_000_000_000),
            max_traders: 1024,
            fallback_listed: false,
            template: 0,
            funding_enabled: false,
        }
    }
    pub fn listing(&self, n: u8, feed: bool) -> Listing {
        let e = &self.e;
        let template = b"{{MARKET_ID}} {{CHAIN_ID}} {{ORACLE}} {{QUESTION}} {{RULES}} {{TAU_UTC}} {{OUTCOME}} {{EVIDENCE}} {{EVIDENCE_HASH}}";
        Listing {
            market_id: id(e, n),
            question: bytes(e, b"Home score above two?"),
            rules: bytes(e, b"Use final score."),
            claim_template: bytes(e, template),
            allow_list: vec![e, bytes(e, HOST)],
            window_start: 1_000,
            window_end: T,
            tau: T,
            monitor: Address::generate(e),
            group_id: id(e, 0),
            group_exclusive: false,
            oi_cap_lots: 20_000,
            l2_deadline_secs: 120,
            void_secs: VOID,
            ai: AiConfig {
                model_id_hashes: vec![e, id(e, 1), id(e, 2), id(e, 3)],
                prompt_hash: id(e, 4),
                calibrator_hash: id(e, 5),
                category_id: id(e, 6),
                high_conf_bps: 9000,
            },
            venue: VenueTerms {
                bond_currency: self.token.clone(),
                min_bond: 1_000_000,
                bond_bps: 1112,
                liveness_l1: 60,
                liveness_auto: 90,
                liveness_reviewed: 180,
            },
            feed: if feed {
                Feed::Source(FeedSpec {
                    url_template: bytes(e, b"https://api.example-sports.com/v1/events/{id}"),
                    url_param: bytes(e, b"evt_1"),
                    auth_ref: id(e, 0),
                    final_path: bytes(e, b"event.status"),
                    final_value: bytes(e, b"FINAL"),
                    value_path: bytes(e, b"event.home"),
                    value_type: 1,
                    decimals: 0,
                    op: 2,
                    target: bytes(e, b"2"),
                    buffer_secs: 900,
                    l1_timeout_secs: 21600,
                })
            } else {
                Feed::None
            },
            dry_run_hash: id(e, 7),
            ambiguity_log_hash: id(e, 8),
        }
    }
    pub fn list(&self, n: u8, feed: bool) -> Id {
        let l = self.listing(n, feed);
        self.o().create_market(&l, &self.engine_args());
        l.market_id
    }
    pub fn report(&self, mid: &Id, outcome: u32) -> Report {
        Report {
            market_id: mid.clone(),
            trust_set_id: 1,
            workflow_id: id(&self.e, 10),
            outcome,
            observed_at: T + 900,
            value_hash: id(&self.e, 88),
            spec_hash: self.o().market(mid).spec_hash,
        }
    }
    pub fn report_sigs(&self, r: &Report) -> Vec<Signature> {
        sign(&self.e, &self.oracle, "report", r, &self.reporter_keys[..2])
    }
    pub fn cre_set(&self, mut t: TrustSetInput) -> u32 {
        t.production = false;
        self.o().create_cre_trust_set(&t, &id(&self.e, 17))
    }
    pub fn try_report(
        &self,
        r: &Report,
        signatures: &Vec<Signature>,
    ) -> Result<Result<(), soroban_sdk::ConversionError>, Result<Error, soroban_sdk::InvokeError>>
    {
        let e = &self.e;
        let f = Address::from_str(e, CRE_TESTNET);
        if f.executable().is_none() {
            e.register_at(&f, relay::Fixture, ());
        }
        let mut metadata = r.workflow_id.to_bytes();
        metadata.append(&id(e, 17).to_bytes());
        let payload = (1u32, e.ledger().network_id(), &self.oracle, r, signatures).to_xdr(e);
        relay::FixtureClient::new(e, &f).try_forward(&self.oracle, &metadata, &payload)
    }
    pub fn submit(&self, r: &Report) {
        self.try_report(r, &self.report_sigs(r)).unwrap().unwrap()
    }
    pub fn panel(&self, mid: &Id) -> PanelResult {
        let e = &self.e;
        PanelResult {
            market_id: mid.clone(),
            phase: 2,
            early_round: 0,
            attempt: 0,
            labels: vec![e, 1, 1, 1],
            calibrated_bps: vec![e, 9000, 9500, 9600],
            evidence_hash: id(e, 77),
            evidence_uri_hash: e.crypto().keccak256(&uri(e)).to_bytes(),
            gate_hash: self.o().market(mid).gate_hash,
            flags: 0,
            trust_set_id: 1,
            deadline: T + 50_000,
        }
    }
    pub fn panel_sig(&self, p: &PanelResult) -> BytesN<64> {
        sign(
            &self.e,
            &self.oracle,
            "panel",
            p,
            std::slice::from_ref(&self.attestor),
        )
        .get(0)
        .unwrap()
        .signature
    }
    pub fn review(&self, mid: &Id, outcome: u32) -> ReviewedProposal {
        let e = &self.e;
        let r = self.o().resolution(mid);
        ReviewedProposal {
            market_id: mid.clone(),
            outcome,
            evidence_hash: id(e, 91),
            evidence_uri_hash: e.crypto().keccak256(&uri(e)).to_bytes(),
            note_hash: id(e, 92),
            attempt: r.attempts,
            rejected_mask: r.rejected_mask,
            early: r.state == State::EarlyReview,
            early_round: r.early_round,
            trust_set_id: 1,
            deadline: T + 50_000,
        }
    }
    pub fn review_sigs(&self, p: &ReviewedProposal) -> Vec<Signature> {
        sign(&self.e, &self.oracle, "reviewed", p, &self.keys[..2])
    }
    pub fn propose(&self, mid: &Id, outcome: u32) {
        let p = self.review(mid, outcome);
        self.o()
            .submit_reviewed_proposal(&p, &uri(&self.e), &self.review_sigs(&p));
    }
}

// Workflow fixtures exercise invoker authorization. The external-Wasm
// suite in cre.rs registers Chainlink's own MockForwarder at this address.
mod relay {
    use super::*;
    #[contract]
    pub struct Fixture;
    #[contractimpl]
    impl Fixture {
        pub fn forward(
            e: Env,
            receiver: Address,
            metadata: Bytes,
            payload: Bytes,
        ) -> Result<(), Error> {
            match OracleClient::new(&e, &receiver).try_on_report(
                &e.current_contract_address(),
                &metadata,
                &payload,
            ) {
                Ok(Ok(())) => Ok(()),
                Err(Ok(err)) => Err(err),
                _ => Err(Error::BadReport),
            }
        }
    }
}
