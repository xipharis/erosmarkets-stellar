use crate::*;
use eros_interfaces::{
    AssertionVenueClient, EngineListing, OutcomeBinding, ResolvableMarketClient,
};
use eros_oracle_core::{bond, claim, feedspec, registry as rules, types as core_types};
use soroban_sdk::{
    contractevent, contractimpl, token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env,
    Symbol, U256,
};

#[contractevent]
pub struct GlobalsSet {
    #[topic]
    pub version: u32,
    pub hash: BytesN<32>,
}
#[contractevent]
pub struct RoleSet {
    #[topic]
    pub role: Symbol,
    pub address: Address,
}
#[contractevent]
pub struct ProviderSet {
    pub host: Bytes,
    pub allowed: bool,
}
#[contractevent]
pub struct AuthRefSet {
    #[topic]
    pub auth_ref: BytesN<32>,
    pub known: bool,
}
#[contractevent]
pub struct CategorySet {
    #[topic]
    pub category_id: BytesN<32>,
    pub category: Category,
}
#[contractevent]
pub struct MarketListed {
    #[topic]
    pub market_id: BytesN<32>,
    pub engine: Address,
    pub tau: u64,
    pub has_feed: bool,
    pub group_id: BytesN<32>,
    pub rules_hash: BytesN<32>,
    pub spec_hash: BytesN<32>,
    pub gate_hash: BytesN<32>,
    pub listing_hash: BytesN<32>,
    pub text_hash: BytesN<32>,
    pub venue_config_hash: BytesN<32>,
    pub dry_run_hash: BytesN<32>,
    pub ambiguity_log_hash: BytesN<32>,
    pub bond_at_cap: u64,
}

// The core takes a plain function pointer. The guest Env is a handle to the
// current host. Only plain byte arrays cross this boundary in native tests.
fn keccak(parts: &[&[u8]]) -> [u8; 32] {
    let env = Env::default();
    let mut data = Bytes::new(&env);
    for part in parts {
        data.extend_from_slice(part);
    }
    env.crypto().keccak256(&data).to_array()
}

pub(crate) fn is_testnet(e: &Env) -> bool {
    e.ledger().network_id()
        == e.crypto()
            .sha256(&Bytes::from_slice(e, b"Test SDF Network ; September 2015"))
            .to_bytes()
}

impl VenueTerms {
    pub(crate) fn core(&self, e: &Env) -> Res<core_types::VenueConfig> {
        Ok(core_types::VenueConfig {
            bond_currency: e
                .crypto()
                .sha256(&(&self.bond_currency).to_xdr(e))
                .to_array(),
            min_bond: self.min_bond.into(),
            bond_bps: self
                .bond_bps
                .try_into()
                .map_err(|_| Error::BadVenueConfig)?,
            liveness_l1: self.liveness_l1,
            liveness_auto: self.liveness_auto,
            liveness_reviewed: self.liveness_reviewed,
        })
    }
}

impl FeedSpec {
    pub(crate) fn core(&self) -> Res<core_types::FeedSpec> {
        Ok(core_types::FeedSpec {
            url_template: self.url_template.to_alloc_vec(),
            url_param: self.url_param.to_alloc_vec(),
            auth_ref: self.auth_ref.to_array(),
            final_path: self.final_path.to_alloc_vec(),
            final_value: self.final_value.to_alloc_vec(),
            value_path: self.value_path.to_alloc_vec(),
            value_type: self.value_type.try_into().map_err(|_| Error::BadFeed)?,
            decimals: self.decimals.try_into().map_err(|_| Error::BadFeed)?,
            op: self.op.try_into().map_err(|_| Error::BadFeed)?,
            target: self.target.to_alloc_vec(),
            buffer_secs: self.buffer_secs,
            l1_timeout_secs: self.l1_timeout_secs,
        })
    }
}

impl Listing {
    fn core(&self, e: &Env) -> Res<core_types::MarketInput> {
        let a = &self.ai;
        if a.model_id_hashes.len() != 3 {
            return Err(Error::BadAiConfig);
        }
        let model = |i| a.model_id_hashes.get_unchecked(i).to_array();
        Ok(core_types::MarketInput {
            market_id: self.market_id.to_array(),
            question: self.question.to_alloc_vec(),
            rules: self.rules.to_alloc_vec(),
            claim_template: self.claim_template.to_alloc_vec(),
            window_start: self.window_start,
            window_end: self.window_end,
            tau: self.tau,
            group_id: self.group_id.to_array(),
            group_exclusive: self.group_exclusive,
            has_feed: self.feed.spec().is_some(),
            feed: self
                .feed
                .spec()
                .map(FeedSpec::core)
                .transpose()?
                .unwrap_or_default(),
            allow_list: self.allow_list.iter().map(|s| s.to_alloc_vec()).collect(),
            ai: core_types::AiConfig {
                model_id_hashes: [model(0), model(1), model(2)],
                prompt_hash: a.prompt_hash.to_array(),
                calibrator_hash: a.calibrator_hash.to_array(),
                category_id: a.category_id.to_array(),
                high_conf_bps: a.high_conf_bps.try_into().map_err(|_| Error::BadAiConfig)?,
            },
            venue: self.venue.core(e)?,
            l2_deadline_secs: self.l2_deadline_secs,
            void_secs: self.void_secs,
            monitor: e.crypto().sha256(&(&self.monitor).to_xdr(e)).to_array(),
            oi_cap_lots: self.oi_cap_lots.into(),
        })
    }
}

fn validate(
    e: &Env,
    c: &Config,
    l: &Listing,
    g: &core_types::Globals,
    min: u64,
) -> Res<core_types::MarketInput> {
    #[cfg(any(not(feature = "retired-price-tests"), target_family = "wasm"))]
    let (m, price) = (l.core(e)?, false);
    #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
    let mut m = l.core(e)?;
    #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
    let price = matches!(l.feed, Feed::PriceEvent(_));
    #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
    if let Feed::PriceEvent(event) = &l.feed {
        prices::validate(e, event, l.tau)?;
        // Preserve the core's minimum void and claim bounds. A price event
        // has an L1 window but no web endpoint or report buffer.
        m.has_feed = true;
        m.feed.l1_timeout_secs = event.capture_secs;
    }
    if rules::times_code(&m, g, e.ledger().timestamp()) != 0 {
        return Err(Error::BadTimes);
    }
    if !price
        && rules::feed_code(&m, g, |id| {
            get(e, &Key::AuthRef(Id::from_array(e, id))).unwrap_or(false)
        }) != 0
    {
        return Err(Error::BadFeed);
    }
    if (!price || !m.allow_list.is_empty())
        && rules::allow_list_code(&m.allow_list, |h| {
            let hash = e.crypto().keccak256(&Bytes::from_slice(e, h)).to_bytes();
            get(e, &Key::Provider(hash)).unwrap_or(false)
        }) != 0
    {
        return Err(Error::BadAllowList);
    }
    if rules::ai_code(&m.ai, g) != 0 {
        return Err(Error::BadAiConfig);
    }
    // The core budgets 20 characters for a decimal chain selector and 44
    // for the oracle. Allow 0x + 64 hex digits and a 56-byte StrKey here.
    let extra = 66usize
        .saturating_sub(claim::LEN_CHAIN_ID)
        .saturating_add(56usize.saturating_sub(claim::LEN_ORACLE));
    let mut bounds = *g;
    bounds.max_claim_bytes = bounds
        .max_claim_bytes
        .checked_sub(u32::try_from(extra).map_err(|_| Error::Overflow)?)
        .ok_or(Error::BadVenueConfig)?;
    let currency = e.crypto().sha256(&(&c.token).to_xdr(e)).to_array();
    if l.venue.bond_currency != c.token
        || rules::venue_code(&m, &bounds, min.into(), &currency) != 0
    {
        return Err(Error::BadVenueConfig);
    }
    Ok(m)
}

fn register_group(e: &Env, l: &Listing) -> Res<()> {
    if l.group_id == zero(e) {
        return Ok(());
    }
    let k = Key::Group(l.group_id.clone());
    if let Some(group) = get::<Group>(e, &k) {
        if group.exclusive != l.group_exclusive {
            return Err(Error::GroupMismatch);
        }
    } else {
        put(
            e,
            &k,
            &Group {
                exclusive: l.group_exclusive,
                yes_lock_holder: None,
                final_yes: None,
            },
        );
    }
    Ok(())
}

pub(crate) fn exclusive(e: &Env, m: &Market) -> Res<Option<Group>> {
    let id = &m.listing.group_id;
    if !m.listing.group_exclusive || id == &zero(e) {
        return Ok(None);
    }
    get(e, &Key::Group(id.clone()))
        .map(Some)
        .ok_or(Error::UnknownGroup)
}

#[contractimpl]
impl Oracle {
    pub fn __constructor(
        env: Env,
        governance: Address,
        guardian: Address,
        token: Address,
        lister: Address,
        sim_mode: bool,
    ) -> Result<(), Error> {
        if sim_mode && !is_testnet(&env) {
            return Err(Error::SimModeOff);
        }
        let decimals = TokenClient::new(&env, &token).decimals();
        let scale = 10i128
            .checked_pow(decimals.checked_sub(6).ok_or(Error::BadDecimals)?)
            .ok_or(Error::BadDecimals)?;
        save_cfg(
            &env,
            &Config {
                governance,
                guardian,
                token,
                scale,
                lister,
                factory: None,
                globals_version: 0,
                trust_set_count: 0,
                active_trust_set_id: 0,
                sim_mode,
            },
        );
        put(&env, &Key::Treasury, &Treasury::default());
        Ok(())
    }

    pub fn config(env: Env) -> Config {
        cfg(&env)
    }

    pub fn set_lister(env: Env, lister: Address) {
        let mut c = governed(&env);
        c.lister = lister.clone();
        save_cfg(&env, &c);
        RoleSet {
            role: Symbol::new(&env, "lister"),
            address: lister,
        }
        .publish(&env);
    }

    pub fn set_factory(env: Env, factory: Address) {
        let mut c = governed(&env);
        c.factory = Some(factory.clone());
        save_cfg(&env, &c);
        RoleSet {
            role: Symbol::new(&env, "factory"),
            address: factory,
        }
        .publish(&env);
    }

    pub fn set_globals(env: Env, g: Globals) -> Result<u32, Error> {
        let mut c = governed(&env);
        let core = g.core()?;
        if rules::globals_code(&core, false) != 0 {
            return Err(Error::BadGlobals);
        }
        let version = inc(c.globals_version)?;
        c.globals_version = version;
        put(&env, &Key::Globals(version), &g);
        save_cfg(&env, &c);
        GlobalsSet {
            version,
            hash: Id::from_array(&env, &rules::globals_hash(&core, keccak)),
        }
        .publish(&env);
        Ok(version)
    }
    pub fn globals(env: Env, version: u32) -> Result<Globals, Error> {
        globals(&env, version)
    }

    pub fn set_provider(env: Env, host: Bytes, allowed: bool) {
        governed(&env);
        put(
            &env,
            &Key::Provider(env.crypto().keccak256(&host).to_bytes()),
            &allowed,
        );
        ProviderSet { host, allowed }.publish(&env);
    }
    pub fn provider_allowed(env: Env, host: Bytes) -> bool {
        get(
            &env,
            &Key::Provider(env.crypto().keccak256(&host).to_bytes()),
        )
        .unwrap_or(false)
    }
    pub fn set_auth_ref(env: Env, auth_ref: BytesN<32>, known: bool) {
        governed(&env);
        put(&env, &Key::AuthRef(auth_ref.clone()), &known);
        AuthRefSet { auth_ref, known }.publish(&env);
    }
    pub fn auth_ref_known(env: Env, auth_ref: BytesN<32>) -> bool {
        get(&env, &Key::AuthRef(auth_ref)).unwrap_or(false)
    }
    pub fn set_category(
        env: Env,
        category_id: BytesN<32>,
        gate_hash: BytesN<32>,
        u95_bps: u32,
        sample_n: u32,
        validated: bool,
    ) {
        governed(&env);
        let category = Category {
            gate_hash,
            u95_bps,
            sample_n,
            validated,
            validated_at: if validated {
                env.ledger().timestamp()
            } else {
                0
            },
        };
        put(&env, &Key::Category(category_id.clone()), &category);
        CategorySet {
            category_id,
            category,
        }
        .publish(&env);
    }
    pub fn category(env: Env, category_id: BytesN<32>) -> Option<Category> {
        get(&env, &Key::Category(category_id))
    }

    /// ST-05. Validate and commit the complete listing and activate the target
    /// atomically. The registry owns all identity, schedule and fallback fields.
    pub fn create_market(env: Env, listing: Listing, engine: EngineListing) -> Result<(), Error> {
        let c = cfg(&env);
        c.lister.require_auth();
        let mid = &listing.market_id;
        if mid == &zero(&env) || env.storage().persistent().has(&Key::Market(mid.clone())) {
            return Err(Error::DuplicateMarket);
        }
        if c.active_trust_set_id == 0 {
            return Err(Error::NoActiveTrustSet);
        }
        let target = c.factory.clone().ok_or(Error::NoFactory)?;
        let ts = trust(&env, c.active_trust_set_id)?;
        let venue = AssertionVenueClient::new(&env, &ts.cfg.venue);
        let min = venue.minimum_bond();
        let now = env.ledger().timestamp();
        let g = globals(&env, c.globals_version)?.core()?;
        let pack = (&listing).to_xdr(&env);
        if pack.len() > 65_536 {
            return Err(Error::BadArgument);
        }
        register_group(&env, &listing)?;
        let m = validate(&env, &c, &listing, &g, min)?;
        let cap = bond::bond_for(m.oi_cap_lots, &m.venue, min.into())
            .and_then(|n| u64::try_from(n).ok())
            .ok_or(Error::Overflow)?;
        // A Tholos instance has fixed terms. Even maximum exposure must
        // need no more than the listed fixed bond on every possible path.
        for secs in [
            listing.venue.liveness_l1,
            listing.venue.liveness_auto,
            listing.venue.liveness_reviewed,
        ] {
            let (fixed, upstream) = venue
                .try_bond_terms(&secs)
                .ok()
                .and_then(Result::ok)
                .ok_or(Error::BadVenueConfig)?;
            if upstream.is_some() && (fixed != listing.venue.min_bond || cap != fixed) {
                return Err(Error::BadVenueConfig);
            }
        }
        treasury::commit(&env, mid, cap)?;
        let spec = match &listing.feed {
            #[cfg(all(feature = "retired-price-tests", not(target_family = "wasm")))]
            Feed::PriceEvent(event) => prices::spec_hash(&env, event).to_array(),
            _ => feedspec::spec_hash(&m.feed, keccak),
        };
        let spec_hash = Id::from_array(&env, &spec);
        let gate_hash = Id::from_array(&env, &rules::gate_hash(&m.ai, keccak));
        let mut l = engine;
        l.market_id = mid.clone();
        l.token = c.token;
        l.registry = env.current_contract_address();
        l.resolution_authority = l.registry.clone();
        l.monitor = listing.monitor.clone();
        l.scheduled_t = listing.tau;
        l.listed_at = now;
        l.rules_hash = Id::from_array(&env, &rules::rules_hash(&m.rules, keccak));
        l.source_hash = Id::from_array(&env, &rules::source_hash(&spec, &m.allow_list, keccak));
        l.capture_grace_secs = core_types::ENGINE_CAPTURE_GRACE_SECS;
        l.fallback_listed = true;
        l.fallback_price_wad = U256::from_u128(&env, core_types::ENGINE_FALLBACK_PRICE_WAD);
        l.void_secs = listing.void_secs.into();
        let client = ResolvableMarketClient::new(&env, &target);
        let listing_hash = client.listing_hash(&l);
        client.create_market(&l, &listing_hash);
        let market = Market {
            listing: listing.clone(),
            engine: target.clone(),
            listing_hash: listing_hash.clone(),
            listed_at: now,
            retry_window_secs: g.retry_window_secs,
            early_ttl_secs: g.early_ttl_secs,
            rules_hash: l.rules_hash.clone(),
            spec_hash: spec_hash.clone(),
            gate_hash: gate_hash.clone(),
            source_hash: l.source_hash,
        };
        put(&env, &Key::Market(mid.clone()), &market);
        let from = if m.has_feed {
            add(m.tau, m.feed.buffer_secs.into())?
        } else {
            0
        };
        save(
            &env,
            &Resolution {
                market_id: mid.clone(),
                state: State::None,
                path: Path::None,
                early_started_at: 0,
                early_round: 0,
                halted_at: 0,
                oi_halt_lots: 0,
                void_deadline: 0,
                trust_set_id: 0,
                globals_version: 0,
                l1_observable_from: from,
                last_request_at: 0,
                request_count: 0,
                l2_started_at: 0,
                retry_opens_at: 0,
                proposed: 0,
                evidence_hash: zero(&env),
                evidence_uri: Bytes::new(&env),
                value_hash: zero(&env),
                attempts: 0,
                rejected_mask: 0,
                assertion_id: None,
                bond: 0,
                proposer: None,
                reward_atoms: 0,
                outcome: 0,
                final_reason: 0,
                voided: false,
            },
        );
        MarketListed {
            market_id: mid.clone(),
            engine: target,
            tau: m.tau,
            has_feed: m.has_feed,
            group_id: listing.group_id,
            rules_hash: l.rules_hash,
            spec_hash,
            gate_hash,
            listing_hash,
            text_hash: env.crypto().keccak256(&pack).to_bytes(),
            venue_config_hash: env
                .crypto()
                .keccak256(&listing.venue.to_xdr(&env))
                .to_bytes(),
            dry_run_hash: listing.dry_run_hash,
            ambiguity_log_hash: listing.ambiguity_log_hash,
            bond_at_cap: cap,
        }
        .publish(&env);
        Ok(())
    }
    pub fn market(env: Env, market_id: BytesN<32>) -> Result<Market, Error> {
        load_market(&env, &market_id)
    }

    /// Fields fixed by the registry in its atomic call to the selected market.
    pub fn outcome_binding(env: Env, market_id: BytesN<32>) -> Result<OutcomeBinding, Error> {
        let m = load_market(&env, &market_id)?;
        Ok(OutcomeBinding {
            market_id,
            target: m.engine,
            token: cfg(&env).token,
            rules_hash: m.rules_hash,
            scheduled_t: m.listing.tau,
            listing_hash: m.listing_hash,
        })
    }
    pub fn group(env: Env, group_id: BytesN<32>) -> Result<Group, Error> {
        get(&env, &Key::Group(group_id)).ok_or(Error::UnknownGroup)
    }
    pub fn resolution(env: Env, market_id: BytesN<32>) -> Result<Resolution, Error> {
        load(&env, &market_id)
    }
}
