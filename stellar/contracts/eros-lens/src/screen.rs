//! What a client needs to draw one market, read at a single ledger: everything in a [`Screen`]
//! describes the same instant, so a client never pairs a price with an older account.

use eros_math::U256;
use eros_risk::{bridge::id_of, Engine, Host, RiskError};
use eros_shell::convert::{i256, u256};
use eros_shell::generated as g;
use soroban_sdk::{contracttype, Env, Vec};

/// Orders at the front of one side that can no longer fill: how many, and the last one's price.
/// A position's health at one hypothetical mark. `status` is the number `account_risk` uses.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HealthAt {
    pub tick: u32,
    pub status: u32,
    pub mark_equity_q: soroban_sdk::I256,
    pub mm_q: soroban_sdk::U256,
    pub im_q: soroban_sdk::U256,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeadOrders {
    pub count: u32,
    pub tick: u32,
}

/// Listing terms and accounting totals that the risk and settlement views do not carry.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MarketTerms {
    pub halted: bool,
    pub template: u32,
    pub funding_enabled: bool,
    pub max_traders: u32,
    pub min_order_lots: u64,
    pub max_order_lots: u64,
    pub deployment_cap_x: soroban_sdk::U256,
    pub long_cap_x: soroban_sdk::U256,
    pub short_cap_x: soroban_sdk::U256,
    pub profile_version: u64,
    pub oi_lots: soroban_sdk::U256,
    pub epoch_rate: soroban_sdk::I256,
    pub epoch_stopped: bool,
    pub reserve_lots: soroban_sdk::I256,
    pub reserve_cash_q: soroban_sdk::I256,
    pub reserve_cap_base_q: soroban_sdk::U256,
    pub slack0_q: soroban_sdk::I256,
    pub slack1_q: soroban_sdk::I256,
}

/// A registered trader's account.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraderScreen {
    pub id: u32,
    pub preview: g::AccountPreview,
    pub risk: g::AccountRiskView,
    /// Bounds of what `release` would pay out now; equal when known exactly. `releasable` narrows
    /// them, which costs too much to finish here.
    pub release_min_atoms: i128,
    pub release_max_atoms: i128,
    /// What `claim` would pay now; 0 until claims open.
    pub claimable_atoms: i128,
    pub claimed: bool,
    /// Counts every change of the position, so a client can prove its trade history is complete.
    pub position_version: u64,
}

/// Locked, nontransferable shares of one market's reserve.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReservePosition {
    pub holders: u64,
    pub total_shares: soroban_sdk::U256,
    pub shares: soroban_sdk::U256,
    pub noticed_shares: soroban_sdk::U256,
    /// When the seven-day redemption notice started; 0 without one.
    pub notice_at: u64,
    pub prepared_atoms: soroban_sdk::U256,
    pub redeemable_shares: soroban_sdk::U256,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Screen {
    pub ledger: u32,
    pub time: u64,
    pub state: eros_shell::types::MarketState,
    pub risk: g::MarketRiskView,
    pub settlement: g::SettlementView,
    pub terms: MarketTerms,
    /// The viewer's free vault balance; 0 without a viewer.
    pub free_atoms: i128,
    /// The viewer's account; empty without a viewer or before its first allocation. (A list because
    /// the SDK cannot encode an optional struct.)
    pub trader: Vec<TraderScreen>,
}

pub(crate) fn terms<H: Host>(env: &Env, e: &Engine<'_, H>) -> Result<MarketTerms, RiskError> {
    let (a, l) = (&e.m.acct, &e.m.cfg.listing);
    let (long, short) = e.leverage_caps()?;
    let (s0, s1) = e.coverage_slacks()?;
    let reserve = a.reserve.get();
    Ok(MarketTerms {
        halted: a.halted != 0,
        template: l.template.into(),
        funding_enabled: a.funding_feature_enabled != 0,
        max_traders: l.max_traders,
        min_order_lots: l.min_order_lots,
        max_order_lots: l.max_order_lots,
        deployment_cap_x: u256(env, l.deployment_cap_x.get()),
        long_cap_x: u256(env, long),
        short_cap_x: u256(env, short),
        profile_version: e.m.cfg.active_version,
        oi_lots: u256(env, a.oi_all_lots.get()),
        epoch_rate: i256(env, a.epoch.rate.get()),
        epoch_stopped: a.epoch.stopped != 0,
        reserve_lots: i256(env, reserve.lots.into()),
        reserve_cash_q: i256(env, reserve.cash_q),
        reserve_cap_base_q: u256(env, a.reserve_cap_base_q.get()),
        slack0_q: i256(env, s0),
        slack1_q: i256(env, s1),
    })
}

pub(crate) fn trader<H: Host>(
    env: &Env,
    e: &Engine<'_, H>,
    owner: &eros_risk::pod::Addr,
) -> Result<Vec<TraderScreen>, RiskError> {
    let Some(row) = e.row_of(owner) else {
        return Ok(Vec::new(env));
    };
    let id = id_of(row);
    let atoms = |v: U256| i128::try_from(v).map_err(|_| RiskError::Arith);
    let claims = e.settlement_status()?.claims_enabled;
    // Zero steps of the search give the account's upper bound.
    let (_, max) = e.usable_release_steps(id, U256::ZERO, U256::MAX, 0)?;
    let all = max == U256::ZERO || e.preview_release(id, max)?.0;
    let t = TraderScreen {
        id,
        preview: g::AccountPreview::of(env, &e.preview_account(id)?),
        risk: g::AccountRiskView::of(env, &e.account_risk_view(id)?),
        release_min_atoms: if all { atoms(max)? } else { 0 },
        release_max_atoms: atoms(max)?,
        claimable_atoms: if claims {
            atoms(e.claim_atoms(owner)?)?
        } else {
            0
        },
        claimed: e.rows[row].settle.trader_claimed != 0,
        position_version: e.rows[row].acct.position_version,
    };
    Ok(Vec::from_array(env, [t]))
}
