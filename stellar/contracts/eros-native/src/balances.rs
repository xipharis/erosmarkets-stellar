//! Cash is either free or reserved for bids. Every complete set moves one
//! atom from the market's cash to its backing pool. Matching never changes
//! either pool. The optional SEP-41 vault keeps its own accounting.
use crate::*;
use soroban_sdk::{contractevent, symbol_short, Symbol};

#[contracttype]
#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub struct Position {
    pub free_atoms: u128,
    /// Shares reserved for resting asks.
    pub ask_atoms: u128,
    /// Cash reserved for resting bids on this outcome.
    pub bid_atoms: u128,
    pub epoch: u64,
}

#[contracttype]
#[derive(Clone, Default, Debug, PartialEq, Eq)]
pub struct SpotAccount {
    pub trader: u32,
    pub cash_atoms: u128,
    pub yes: Position,
    pub no: Position,
    pub claimed: bool,
}

#[contracttype]
#[derive(Clone, Default, Debug)]
pub struct SpotTotals {
    /// Free cash and cash on resting bids, including matched proceeds.
    pub cash_atoms: u128,
    /// Complete sets less merges and claims actually paid.
    pub backing_atoms: u128,
    pub yes_atoms: u128,
    pub no_atoms: u128,
    pub traders: u32,
}

#[contractevent]
struct SpotMovement {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    owner: Address,
    action: Symbol,
    atoms: u128,
}

#[contractevent]
struct SharesTransferred {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    owner: Address,
    receiver: Address,
    yes: bool,
    atoms: u128,
}

#[contractevent]
struct SpotClaimed {
    #[topic]
    market_id: BytesN<32>,
    #[topic]
    owner: Address,
    cash_atoms: u128,
    yes_atoms: u128,
    no_atoms: u128,
    paid_atoms: u128,
}

pub(crate) fn add(a: u128, b: u128) -> Res<u128> {
    a.checked_add(b).ok_or(Error::Overflow)
}
pub(crate) fn sub(a: u128, b: u128) -> Res<u128> {
    a.checked_sub(b).ok_or(Error::InsufficientBalance)
}

impl SpotAccount {
    pub(crate) fn side(&self, yes: bool) -> &Position {
        if yes {
            &self.yes
        } else {
            &self.no
        }
    }
    pub(crate) fn side_mut(&mut self, yes: bool) -> &mut Position {
        if yes {
            &mut self.yes
        } else {
            &mut self.no
        }
    }
    pub(crate) fn release_all(&mut self, yes: bool) -> Res<()> {
        let p = self.side_mut(yes);
        p.epoch = p.epoch.checked_add(1).ok_or(Error::Overflow)?;
        p.free_atoms = add(p.free_atoms, core::mem::take(&mut p.ask_atoms))?;
        let released = core::mem::take(&mut p.bid_atoms);
        self.cash_atoms = add(self.cash_atoms, released)?;
        Ok(())
    }
}

pub(crate) fn active(e: &Env, id: &Id) -> Res<()> {
    let s = spot::read(e, id)?;
    if s.halted || e.ledger().timestamp() >= s.listing.scheduled_t {
        return Err(Error::TradingClosed);
    }
    Ok(())
}

fn totals(e: &Env, id: &Id) -> Res<SpotTotals> {
    get(e, &Key::Totals(id.clone())).ok_or(Error::NotListed)
}

pub(crate) fn account(e: &Env, id: &Id, who: &Address) -> Res<SpotAccount> {
    get(e, &Key::Account(id.clone(), who.clone())).ok_or(Error::NoAccount)
}

pub(crate) fn trader(e: &Env, id: &Id, row: u32) -> Res<Address> {
    get(e, &Key::Trader(id.clone(), row)).ok_or(Error::NoAccount)
}

pub(crate) fn save(e: &Env, id: &Id, who: &Address, a: &SpotAccount) {
    put(e, &Key::Account(id.clone(), who.clone()), a);
}

fn register(e: &Env, id: &Id, who: &Address, t: &mut SpotTotals) -> Res<SpotAccount> {
    if let Some(a) = get(e, &Key::Account(id.clone(), who.clone())) {
        return Ok(a);
    }
    if *who == e.current_contract_address() {
        return Err(Error::BadRecipient);
    }
    t.traders = t.traders.checked_add(1).ok_or(Error::Overflow)?;
    put(e, &Key::Trader(id.clone(), t.traders), who);
    Ok(SpotAccount {
        trader: t.traders,
        ..SpotAccount::default()
    })
}

fn authorize(owner: &Address, amount: u128) -> Res<()> {
    owner.require_auth();
    if amount == 0 {
        return Err(Error::ZeroAmount);
    }
    Ok(())
}

fn record(
    e: &Env,
    id: Id,
    owner: Address,
    a: &SpotAccount,
    t: &SpotTotals,
    action: Symbol,
    atoms: u128,
) {
    save(e, &id, &owner, a);
    put(e, &Key::Totals(id.clone()), t);
    SpotMovement {
        market_id: id,
        owner,
        action,
        atoms,
    }
    .publish(e);
}

#[contractimpl]
impl Native {
    pub fn account(env: Env, market_id: BytesN<32>, owner: Address) -> Result<SpotAccount, Error> {
        totals(&env, &market_id)?;
        Ok(get(&env, &Key::Account(market_id, owner)).unwrap_or_default())
    }

    pub fn totals(env: Env, market_id: BytesN<32>) -> Result<SpotTotals, Error> {
        totals(&env, &market_id)
    }

    pub fn deposit(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        atoms: u128,
    ) -> Result<(), Error> {
        authorize(&owner, atoms)?;
        active(&env, &market_id)?;
        let mut t = totals(&env, &market_id)?;
        let mut a = register(&env, &market_id, &owner, &mut t)?;
        a.cash_atoms = add(a.cash_atoms, atoms)?;
        t.cash_atoms = add(t.cash_atoms, atoms)?;
        vault::transfer(
            &env,
            &cfg(&env)?,
            &owner,
            &env.current_contract_address(),
            atoms,
        )?;
        record(
            &env,
            market_id,
            owner,
            &a,
            &t,
            symbol_short!("deposit"),
            atoms,
        );
        Ok(())
    }

    pub fn withdraw(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        atoms: u128,
    ) -> Result<(), Error> {
        authorize(&owner, atoms)?;
        let mut t = totals(&env, &market_id)?;
        let mut a = account(&env, &market_id, &owner)?;
        a.cash_atoms = sub(a.cash_atoms, atoms)?;
        t.cash_atoms = sub(t.cash_atoms, atoms)?;
        vault::transfer(
            &env,
            &cfg(&env)?,
            &env.current_contract_address(),
            &owner,
            atoms,
        )?;
        record(
            &env,
            market_id,
            owner,
            &a,
            &t,
            symbol_short!("withdraw"),
            atoms,
        );
        Ok(())
    }

    pub fn split_sets(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        atoms: u128,
    ) -> Result<(), Error> {
        authorize(&owner, atoms)?;
        active(&env, &market_id)?;
        let mut a = account(&env, &market_id, &owner)?;
        let mut t = totals(&env, &market_id)?;
        a.cash_atoms = sub(a.cash_atoms, atoms)?;
        a.yes.free_atoms = add(a.yes.free_atoms, atoms)?;
        a.no.free_atoms = add(a.no.free_atoms, atoms)?;
        t.cash_atoms = sub(t.cash_atoms, atoms)?;
        t.backing_atoms = add(t.backing_atoms, atoms)?;
        t.yes_atoms = add(t.yes_atoms, atoms)?;
        t.no_atoms = add(t.no_atoms, atoms)?;
        record(
            &env,
            market_id,
            owner,
            &a,
            &t,
            symbol_short!("split"),
            atoms,
        );
        Ok(())
    }

    pub fn merge_sets(
        env: Env,
        owner: Address,
        market_id: BytesN<32>,
        atoms: u128,
    ) -> Result<(), Error> {
        authorize(&owner, atoms)?;
        if spot::read(&env, &market_id)?.final_outcome != 0 {
            return Err(Error::Resolved);
        }
        let mut a = account(&env, &market_id, &owner)?;
        let mut t = totals(&env, &market_id)?;
        a.yes.free_atoms = sub(a.yes.free_atoms, atoms)?;
        a.no.free_atoms = sub(a.no.free_atoms, atoms)?;
        a.cash_atoms = add(a.cash_atoms, atoms)?;
        t.cash_atoms = add(t.cash_atoms, atoms)?;
        t.backing_atoms = sub(t.backing_atoms, atoms)?;
        t.yes_atoms = sub(t.yes_atoms, atoms)?;
        t.no_atoms = sub(t.no_atoms, atoms)?;
        record(
            &env,
            market_id,
            owner,
            &a,
            &t,
            symbol_short!("merge"),
            atoms,
        );
        Ok(())
    }

    pub fn transfer_shares(
        env: Env,
        owner: Address,
        receiver: Address,
        market_id: BytesN<32>,
        yes: bool,
        atoms: u128,
    ) -> Result<(), Error> {
        authorize(&owner, atoms)?;
        if owner == receiver {
            return Err(Error::BadRecipient);
        }
        active(&env, &market_id)?;
        let mut t = totals(&env, &market_id)?;
        let mut from = account(&env, &market_id, &owner)?;
        let mut to = register(&env, &market_id, &receiver, &mut t)?;
        from.side_mut(yes).free_atoms = sub(from.side(yes).free_atoms, atoms)?;
        to.side_mut(yes).free_atoms = add(to.side(yes).free_atoms, atoms)?;
        save(&env, &market_id, &owner, &from);
        save(&env, &market_id, &receiver, &to);
        put(&env, &Key::Totals(market_id.clone()), &t);
        SharesTransferred {
            market_id,
            owner,
            receiver,
            yes,
            atoms,
        }
        .publish(&env);
        Ok(())
    }

    /// Anyone can pay the owner. Retire both book epochs first, so orders
    /// cannot reserve funds forever or release them twice after finality.
    pub fn claim(env: Env, market_id: BytesN<32>, owner: Address) -> Result<u128, Error> {
        let outcome = spot::read(&env, &market_id)?.final_outcome;
        if outcome == 0 {
            return Err(Error::FinalityNotAccepted);
        }
        let mut a = account(&env, &market_id, &owner)?;
        if a.claimed {
            return Err(Error::AlreadyClaimed);
        }
        a.release_all(true)?;
        a.release_all(false)?;
        let cash_atoms = core::mem::take(&mut a.cash_atoms);
        let yes_atoms = core::mem::take(&mut a.yes.free_atoms);
        let no_atoms = core::mem::take(&mut a.no.free_atoms);
        let value = match outcome {
            1 => no_atoms,
            2 => yes_atoms,
            3 => add(yes_atoms, no_atoms)? / 2,
            _ => return Err(Error::BadOutcome),
        };
        let mut t = totals(&env, &market_id)?;
        t.cash_atoms = sub(t.cash_atoms, cash_atoms)?;
        t.backing_atoms = sub(t.backing_atoms, value)?;
        t.yes_atoms = sub(t.yes_atoms, yes_atoms)?;
        t.no_atoms = sub(t.no_atoms, no_atoms)?;
        a.claimed = true;
        save(&env, &market_id, &owner, &a);
        put(&env, &Key::Totals(market_id.clone()), &t);
        let paid_atoms = add(cash_atoms, value)?;
        vault::transfer(
            &env,
            &cfg(&env)?,
            &env.current_contract_address(),
            &owner,
            paid_atoms,
        )?;
        SpotClaimed {
            market_id,
            owner,
            cash_atoms,
            yes_atoms,
            no_atoms,
            paid_atoms,
        }
        .publish(&env);
        Ok(paid_atoms)
    }
}
