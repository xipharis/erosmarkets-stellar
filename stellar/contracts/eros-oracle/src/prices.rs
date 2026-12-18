//! ST-11. The listing commits the complete comparison and all provider identities.
//! Prices and timestamps never come from the caller. Only a bonded verdict pays.
use crate::*;
use soroban_sdk::{
    contractevent, contractimpl, contracttype, symbol_short, xdr::ToXdr, Address, Bytes, BytesN,
    Env, Executable, IntoVal, InvokeError, String, Symbol, TryFromVal, Val, Vec, I256, U256,
};

#[contracttype]
#[derive(Clone, Debug)]
pub enum PriceAsset {
    /// SEP-40 Other(symbol), with USD base and an exact price at T.
    Reflector(Symbol),
    /// A per-asset MultiFeed contract. The provider's package timestamp is in ms.
    RedStone(String),
    /// Data Feeds proxy and its 32-byte data ID.
    Chainlink(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PriceProvider {
    pub contract: Address,
    pub asset: PriceAsset,
    pub decimals: u32,
    pub wasm_hash: BytesN<32>,
}
#[contracttype]
#[derive(Clone, Copy, Debug)]
pub enum PriceComparator {
    Lt,
    Le,
    Eq,
    Ge,
    Gt,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PriceEvent {
    pub providers: Vec<PriceProvider>,
    pub comparator: PriceComparator,
    pub threshold_wad: u128,
    pub observed_at: u64,
    pub max_age_secs: u32,
    pub capture_secs: u32,
    pub quorum: u32,
}

#[contracttype]
#[derive(Clone, Debug)]
pub struct PriceCapture {
    pub price_wad: u128,
    pub timestamp_ms: u64,
    pub captured_at: u64,
    pub round_id: u64,
}

#[contractevent]
pub struct PriceProviderSet {
    #[topic]
    pub provider: Address,
    pub binding: BytesN<32>,
    pub allowed: bool,
}
#[contractevent]
pub struct PriceCaptured {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub provider: Address,
    pub observation: PriceCapture,
}

#[contracttype]
#[derive(Clone)]
struct ReflectorPoint {
    price: i128,
    timestamp: u64,
}
#[contracttype]
#[derive(Clone)]
struct RedStonePoint {
    price: U256,
    package_timestamp: u64,
    write_timestamp: u64,
}
#[contracttype]
#[derive(Clone, PartialEq, Eq)]
struct ChainlinkRound {
    answer: I256,
    round_id: u64,
    timestamp: u64,
}

fn testnet(e: &Env) -> Res<()> {
    if !registry::is_testnet(e) {
        return Err(Error::WrongNetwork);
    }
    Ok(())
}

pub(crate) fn spec_hash(e: &Env, event: &PriceEvent) -> Id {
    e.crypto()
        .keccak256(&(symbol_short!("price_v1"), event).to_xdr(e))
        .to_bytes()
}

fn binding(e: &Env, p: &PriceProvider) -> Id {
    e.crypto().sha256(&p.to_xdr(e)).to_bytes()
}

fn pinned(p: &PriceProvider) -> bool {
    p.contract.executable() == Some(Executable::Wasm(p.wasm_hash.clone()))
}

fn kind(p: &PriceProvider) -> u32 {
    match p.asset {
        PriceAsset::Reflector(_) => 1,
        PriceAsset::RedStone(_) => 2,
        PriceAsset::Chainlink(_) => 4,
    }
}

pub(crate) fn validate(e: &Env, event: &PriceEvent, tau: u64) -> Res<()> {
    testnet(e)?;
    let n = event.providers.len();
    if !(1..=3).contains(&n)
        || !(1..=n).contains(&event.quorum)
        || event.observed_at != tau
        || tau.checked_mul(1000).is_none()
        || event.threshold_wad == 0
        || !(1..=300).contains(&event.capture_secs)
    {
        return Err(Error::BadPriceEvent);
    }
    let mut seen = 0;
    let mut addresses = Vec::new(e);
    for p in event.providers.iter() {
        if seen & kind(&p) != 0
            || addresses.contains(&p.contract)
            || !pinned(&p)
            || !get::<bool>(e, &Key::PriceProvider(binding(e, &p))).unwrap_or(false)
        {
            return Err(Error::BadPriceProvider);
        }
        if matches!(p.asset, PriceAsset::Reflector(_)) {
            let step: u32 = call(e, &p, "resolution", ()).ok_or(Error::BadPriceProvider)?;
            if step == 0 || !tau.is_multiple_of(u64::from(step)) {
                return Err(Error::BadPriceEvent);
            }
        }
        seen |= kind(&p);
        addresses.push_back(p.contract);
    }
    Ok(())
}

// A contract error, trap, missing method, or incompatible return type is no vote.
fn call<T: TryFromVal<Env, Val>>(
    e: &Env,
    p: &PriceProvider,
    name: &str,
    args: impl IntoVal<Env, Vec<Val>>,
) -> Option<T> {
    e.try_invoke_contract::<T, InvokeError>(&p.contract, &Symbol::new(e, name), args.into_val(e))
        .ok()?
        .ok()
}

fn read(e: &Env, p: &PriceProvider, event: &PriceEvent, now: u64) -> Option<PriceCapture> {
    let t = event.observed_at;
    let at = t.checked_mul(1000)?;
    let (raw, stamp, round_id) = match &p.asset {
        PriceAsset::Reflector(symbol) => {
            let usd = (symbol_short!("Other"), symbol_short!("USD"));
            if call::<u32>(e, p, "decimals", ())? != p.decimals
                || call::<(Symbol, Symbol)>(e, p, "base", ())? != usd
            {
                return None;
            }
            let asset = (symbol_short!("Other"), symbol);
            let point = call::<Option<ReflectorPoint>>(e, p, "price", (asset, t))??;
            if point.timestamp != t {
                return None;
            }
            (u128::try_from(point.price).ok()?, at, 0)
        }
        PriceAsset::RedStone(feed) => {
            if now > t.checked_add(event.capture_secs.into())?
                || call::<u64>(e, p, "decimals", ())? != u64::from(p.decimals)
                || call::<String>(e, p, "feed_id", ())? != *feed
            {
                return None;
            }
            let point: RedStonePoint = call(e, p, "read_price_data", ())?;
            if point.write_timestamp < point.package_timestamp
                || point.write_timestamp > now.checked_mul(1000)?
            {
                return None;
            }
            (point.price.to_u128()?, point.package_timestamp, 0)
        }
        PriceAsset::Chainlink(id) => {
            if now > t.checked_add(event.capture_secs.into())?
                || call::<u32>(e, p, "decimals", (id,))? != p.decimals
            {
                return None;
            }
            let point: ChainlinkRound = call(e, p, "latest_round", (id, p.decimals))?;
            if point.round_id == 0
                || call::<ChainlinkRound>(e, p, "get_round", (id, point.round_id, p.decimals))?
                    != point
            {
                return None;
            }
            (
                u128::try_from(point.answer.to_i128()?).ok()?,
                point.timestamp.checked_mul(1000)?,
                point.round_id,
            )
        }
    };
    // No post-T observation, even by one millisecond. Age is relative to
    // the listed instant, independent of when a keeper submitted the transaction.
    if raw == 0
        || stamp == 0
        || at.checked_sub(stamp)? > u64::from(event.max_age_secs).checked_mul(1000)?
    {
        return None;
    }
    let scale = 10u128.checked_pow(18u32.checked_sub(p.decimals)?)?;
    Some(PriceCapture {
        price_wad: raw.checked_mul(scale)?,
        timestamp_ms: stamp,
        captured_at: now,
        round_id,
    })
}

fn begin(e: &Env, mid: &Id) -> Res<(Market, Resolution)> {
    testnet(e)?;
    let market = load_market(e, mid)?;
    if !matches!(market.listing.feed, Feed::PriceEvent(_)) {
        return Err(Error::NoFeed);
    }
    if e.ledger().timestamp() < market.listing.tau {
        return Err(Error::TooEarly);
    }
    let mut r = load(e, mid)?;
    if r.state == State::None {
        lifecycle::pending(e, &market, &mut r)?;
        save(e, &r);
    }
    Ok((market, r))
}

fn capture(e: &Env, mid: &Id, event: &PriceEvent, p: &PriceProvider) -> Option<PriceCapture> {
    let key = Key::PriceCapture(mid.clone(), p.contract.clone());
    if let Some(old) = get(e, &key) {
        return Some(old);
    }
    if !pinned(p) {
        return None;
    }
    let observation = read(e, p, event, e.ledger().timestamp())?;
    put(e, &key, &observation);
    PriceCaptured {
        market_id: mid.clone(),
        provider: p.contract.clone(),
        observation: observation.clone(),
    }
    .publish(e);
    Some(observation)
}

fn compare(event: &PriceEvent, price: u128) -> bool {
    let t = event.threshold_wad;
    match event.comparator {
        PriceComparator::Lt => price < t,
        PriceComparator::Le => price <= t,
        PriceComparator::Eq => price == t,
        PriceComparator::Ge => price >= t,
        PriceComparator::Gt => price > t,
    }
}

#[contractimpl]
impl Oracle {
    /// Authorize an exact deployment, asset and precision for future listings.
    pub fn set_price_provider(
        env: Env,
        provider: PriceProvider,
        allowed: bool,
    ) -> Result<(), Error> {
        testnet(&env)?;
        governed(&env);
        if allowed {
            let valid = match &provider.asset {
                PriceAsset::Reflector(s) => *s != Symbol::new(&env, ""),
                PriceAsset::RedStone(s) => !s.is_empty() && s.len() <= 32,
                PriceAsset::Chainlink(id) => *id != zero(&env) && provider.decimals == 18,
            };
            if !valid
                || provider.decimals > 18
                || provider.contract == env.current_contract_address()
                || !pinned(&provider)
            {
                return Err(Error::BadPriceProvider);
            }
        }
        let binding = binding(&env, &provider);
        put(&env, &Key::PriceProvider(binding.clone()), &allowed);
        PriceProviderSet {
            provider: provider.contract,
            binding,
            allowed,
        }
        .publish(&env);
        Ok(())
    }
    pub fn price_provider_allowed(env: Env, provider: PriceProvider) -> bool {
        get(&env, &Key::PriceProvider(binding(&env, &provider))).unwrap_or(false)
    }
    pub fn price_capture(
        env: Env,
        market_id: BytesN<32>,
        provider: Address,
    ) -> Option<PriceCapture> {
        get(&env, &Key::PriceCapture(market_id, provider))
    }
    /// First valid sample wins. The provider chooses its timestamp, never the caller.
    pub fn capture_price(
        env: Env,
        market_id: BytesN<32>,
        provider: Address,
    ) -> Result<bool, Error> {
        let (m, r) = begin(&env, &market_id)?;
        if r.state != State::L1Pending || env.ledger().timestamp() >= r.void_deadline {
            return Ok(false);
        }
        let Feed::PriceEvent(event) = &m.listing.feed else {
            return Err(Error::NoFeed);
        };
        let p = event
            .providers
            .iter()
            .find(|p| p.contract == provider)
            .ok_or(Error::BadPriceProvider)?;
        if Self::price_capture(env.clone(), market_id.clone(), provider).is_some() {
            return Ok(false);
        }
        Ok(capture(&env, &market_id, event, &p).is_some())
    }
    /// All listed sources participate. A dissent or missing source vetoes even
    /// a numerical quorum. Save good samples for a later retry on a partial read.
    pub fn propose_price(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        let (m, mut r) = begin(&env, &market_id)?;
        if r.state != State::L1Pending || env.ledger().timestamp() >= r.void_deadline {
            return Ok(false);
        }
        let Feed::PriceEvent(event) = &m.listing.feed else {
            return Err(Error::NoFeed);
        };
        let mut samples = Vec::new(&env);
        let mut yes = 0;
        for p in event.providers.iter() {
            if let Some(sample) = capture(&env, &market_id, event, &p) {
                if compare(event, sample.price_wad) {
                    yes = inc(yes)?;
                }
                samples.push_back(sample);
            }
        }
        let n = samples.len();
        if n < event.quorum || n != event.providers.len() || (yes != 0 && yes != n) {
            return Ok(false);
        }
        let outcome = if yes == n { 1 } else { 2 };
        let evidence = (
            symbol_short!("price_v1"),
            env.ledger().network_id(),
            env.current_contract_address(),
            market_id,
            m.spec_hash,
            samples,
        )
            .to_xdr(&env);
        let hash = env.crypto().keccak256(&evidence).to_bytes();
        r.value_hash = hash.clone();
        proposals::propose(&env, &mut r, outcome, Path::L1, hash, Bytes::new(&env));
        save(&env, &r);
        Ok(true)
    }
}
