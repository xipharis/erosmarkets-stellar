//! One atom of collateral tokens a complete set (one YES and one NO atom).
//! The same vault can bind a spot listing here or a leveraged market elsewhere.
use crate::*;
use eros_interfaces::{OutcomeRegistryClient, OutcomeSourceClient, OutcomeState};
use soroban_sdk::{contractevent, symbol_short, xdr::ToXdr, U256};

const MAX_ISSUANCE_CAP: u128 = 1_000_000_000_000_000_000_000_000_000_000;

#[contracttype]
#[derive(Clone, Debug)]
pub struct OutcomeVault {
    pub market_id: BytesN<32>,
    pub rules_hash: BytesN<32>,
    pub scheduled_t: u64,
    pub issuance_cap: u128,
    pub yes: Address,
    pub no: Address,
    pub target: Option<Address>,
    pub listing_hash: BytesN<32>,
    pub resolved: bool,
    pub final_outcome: u32,
    pub payout_yes_wad: U256,
    /// Net splits less merges. Fixed after resolution.
    pub outstanding_sets: u128,
    pub total_redeemed_atoms: u128,
}

#[contractevent]
pub struct OutcomeVaultCreated {
    #[topic]
    pub market_id: BytesN<32>,
    pub yes: Address,
    pub no: Address,
    pub issuance_cap: u128,
}
#[contractevent]
pub struct Bound {
    #[topic]
    pub market_id: BytesN<32>,
    pub target: Address,
    pub listing_hash: BytesN<32>,
}
#[contractevent]
pub struct Split {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub receiver: Address,
    pub atoms: u64,
}
#[contractevent]
pub struct Merged {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub receiver: Address,
    pub atoms: u64,
}
#[contractevent]
pub struct ResolutionSynced {
    #[topic]
    pub market_id: BytesN<32>,
    pub outcome: u32,
    pub payout_yes_wad: U256,
    pub snapshot_id: BytesN<32>,
    pub outstanding_sets: u128,
}
#[contractevent]
pub struct Redeemed {
    #[topic]
    pub market_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub receiver: Address,
    pub yes_atoms: u64,
    pub no_atoms: u64,
    pub paid: u64,
}

fn read(e: &Env, id: &Id) -> Res<OutcomeVault> {
    get(e, &Key::Vault(id.clone())).ok_or(Error::NoVault)
}

fn save(e: &Env, v: &OutcomeVault) {
    put(e, &Key::Vault(v.market_id.clone()), v);
}

fn issue_token(e: &Env, mid: &Id, yes: bool) -> Res<Address> {
    let salt = e
        .crypto()
        .sha256(&(symbol_short!("outcome"), mid, yes).to_xdr(e))
        .to_bytes();
    let deployer = e.deployer().with_current_contract(salt);
    let init = Init::Outcome(e.current_contract_address(), mid.clone(), yes);
    // Native test contracts have no deployable code. Use the same constructor
    // and derived address. In WASM tests the real deploy_contract path runs.
    #[cfg(test)]
    {
        Ok(e.register_at(&deployer.deployed_address(), Native, (init,)))
    }
    #[cfg(not(test))]
    {
        let Some(soroban_sdk::Executable::Wasm(hash)) = e.current_contract_address().executable()
        else {
            return Err(Error::BadConfig);
        };
        Ok(deployer.deploy_contract(soroban_sdk::ContractExecutable::Wasm(hash), (init,)))
    }
}

fn source(e: &Env, v: &OutcomeVault) -> Res<OutcomeState> {
    let target = v.target.as_ref().ok_or(Error::NotBound)?;
    if target == &e.current_contract_address() {
        spot::state(e, &v.market_id)
    } else {
        Ok(OutcomeSourceClient::new(e, target).outcome_state(&v.market_id))
    }
}

fn open(e: &Env, v: &OutcomeVault) -> Res<bool> {
    if v.target.is_none() || v.resolved || e.ledger().timestamp() >= v.scheduled_t {
        return Ok(false);
    }
    Ok(!source(e, v)?.halted)
}

pub(crate) fn transfer(e: &Env, c: &Config, from: &Address, to: &Address, atoms: u128) -> Res<()> {
    if from == to {
        return Err(Error::BadRecipient);
    }
    if atoms > 0 {
        let amount = i128::try_from(atoms)
            .map_err(|_| Error::Overflow)?
            .checked_mul(c.scale)
            .ok_or(Error::Overflow)?;
        let token = TokenClient::new(e, &c.token);
        let before = token.balance(to);
        token.transfer(from, to, &amount);
        if token.balance(to).checked_sub(before) != Some(amount) {
            return Err(Error::InexactTransfer);
        }
    }
    Ok(())
}

fn burn_and_pay(
    e: &Env,
    v: &OutcomeVault,
    owner: &Address,
    to: &Address,
    yes: u64,
    no: u64,
    pay: u64,
) -> Res<()> {
    for (token, n) in [(&v.yes, yes), (&v.no, no)] {
        if n > 0 {
            TokenClient::new(e, token).burn(owner, &i128::from(n));
        }
    }
    transfer(e, &cfg(e)?, &e.current_contract_address(), to, pay.into())
}

fn value(e: &Env, v: &OutcomeVault, yes: &U256, no: &U256) -> Res<U256> {
    if !v.resolved {
        return Err(Error::NotResolved);
    }
    // One floor after summing both legs preserves a complete set exactly.
    let wad = U256::from_u128(e, WAD);
    let price = &v.payout_yes_wad;
    let other = wad.checked_sub(price).ok_or(Error::BadSettlementPrice)?;
    let a = yes.checked_mul(price).ok_or(Error::Overflow)?;
    let b = no.checked_mul(&other).ok_or(Error::Overflow)?;
    a.checked_add(&b)
        .and_then(|n| n.checked_div(&wad))
        .ok_or(Error::Overflow)
}

#[contractimpl]
impl Native {
    pub fn create_outcome_vault(
        env: Env,
        market_id: BytesN<32>,
        rules_hash: BytesN<32>,
        scheduled_t: u64,
        issuance_cap: u128,
    ) -> Result<OutcomeVault, Error> {
        cfg(&env)?.governance.require_auth();
        let zero = Id::from_array(&env, &[0; 32]);
        if market_id == zero
            || rules_hash == zero
            || scheduled_t <= env.ledger().timestamp()
            || !(1..=MAX_ISSUANCE_CAP).contains(&issuance_cap)
        {
            return Err(Error::BadConfig);
        }
        if env
            .storage()
            .persistent()
            .has(&Key::Vault(market_id.clone()))
        {
            return Err(Error::VaultExists);
        }
        let yes = issue_token(&env, &market_id, true)?;
        let no = issue_token(&env, &market_id, false)?;
        let v = OutcomeVault {
            market_id: market_id.clone(),
            rules_hash,
            scheduled_t,
            issuance_cap,
            yes: yes.clone(),
            no: no.clone(),
            target: None,
            listing_hash: zero,
            resolved: false,
            final_outcome: 0,
            payout_yes_wad: U256::from_u32(&env, 0),
            outstanding_sets: 0,
            total_redeemed_atoms: 0,
        };
        save(&env, &v);
        OutcomeVaultCreated {
            market_id,
            yes,
            no,
            issuance_cap,
        }
        .publish(&env);
        Ok(v)
    }

    pub fn vault(env: Env, market_id: BytesN<32>) -> Result<OutcomeVault, Error> {
        read(&env, &market_id)
    }

    pub fn bind_market(env: Env, market_id: BytesN<32>) -> Result<Address, Error> {
        let mut v = read(&env, &market_id)?;
        if v.target.is_some() {
            return Err(Error::AlreadyBound);
        }
        let c = cfg(&env)?;
        let b = OutcomeRegistryClient::new(&env, &c.oracle).outcome_binding(&market_id);
        if b.market_id != market_id
            || b.token != c.token
            || b.rules_hash != v.rules_hash
            || b.scheduled_t != v.scheduled_t
        {
            return Err(Error::BindingMismatch);
        }
        if b.target == env.current_contract_address() {
            let s = spot::read(&env, &market_id)?;
            if s.listing_hash != b.listing_hash
                || s.listing.rules_hash != v.rules_hash
                || s.listing.scheduled_t != v.scheduled_t
            {
                return Err(Error::BindingMismatch);
            }
        }
        v.target = Some(b.target.clone());
        v.listing_hash = b.listing_hash.clone();
        // Confirm the registered target is live and can supply settlement state.
        source(&env, &v)?;
        save(&env, &v);
        Bound {
            market_id,
            target: b.target.clone(),
            listing_hash: b.listing_hash,
        }
        .publish(&env);
        Ok(b.target)
    }

    pub fn view_issuance_open(env: Env, market_id: BytesN<32>) -> Result<bool, Error> {
        open(&env, &read(&env, &market_id)?)
    }

    pub fn split(
        env: Env,
        market_id: BytesN<32>,
        owner: Address,
        receiver: Address,
        atoms: u64,
    ) -> Result<(), Error> {
        owner.require_auth();
        if atoms == 0 {
            return Err(Error::ZeroAmount);
        }
        let mut v = read(&env, &market_id)?;
        if !open(&env, &v)? {
            return Err(Error::IssuanceClosed);
        }
        v.outstanding_sets = v
            .outstanding_sets
            .checked_add(atoms.into())
            .filter(|n| *n <= v.issuance_cap)
            .ok_or(Error::CapExceeded)?;
        transfer(
            &env,
            &cfg(&env)?,
            &owner,
            &env.current_contract_address(),
            atoms.into(),
        )?;
        for token in [&v.yes, &v.no] {
            NativeClient::new(&env, token).mint(&receiver, &i128::from(atoms));
        }
        save(&env, &v);
        Split {
            market_id,
            owner,
            receiver,
            atoms,
        }
        .publish(&env);
        Ok(())
    }

    pub fn merge(
        env: Env,
        market_id: BytesN<32>,
        owner: Address,
        receiver: Address,
        atoms: u64,
    ) -> Result<(), Error> {
        owner.require_auth();
        if atoms == 0 {
            return Err(Error::ZeroAmount);
        }
        let mut v = read(&env, &market_id)?;
        if v.target.is_none() {
            return Err(Error::NotBound);
        }
        if v.resolved {
            return Err(Error::Resolved);
        }
        v.outstanding_sets = v
            .outstanding_sets
            .checked_sub(atoms.into())
            .ok_or(Error::Overflow)?;
        burn_and_pay(&env, &v, &owner, &receiver, atoms, atoms, atoms)?;
        save(&env, &v);
        Merged {
            market_id,
            owner,
            receiver,
            atoms,
        }
        .publish(&env);
        Ok(())
    }

    pub fn sync_resolution(env: Env, market_id: BytesN<32>) -> Result<U256, Error> {
        let mut v = read(&env, &market_id)?;
        if v.resolved {
            return Ok(v.payout_yes_wad);
        }
        let state = source(&env, &v)?;
        let wad = U256::from_u128(&env, WAD);
        let price = match state.final_outcome {
            1 => U256::from_u32(&env, 0),
            2 => wad.clone(),
            3 => state.invalid_price_wad.ok_or(Error::InvalidPricePending)?,
            _ => return Err(Error::FinalityNotAccepted),
        };
        if price > wad {
            return Err(Error::BadSettlementPrice);
        }
        if !state.halted {
            return Err(Error::FinalityNotAccepted);
        }
        v.resolved = true;
        v.final_outcome = state.final_outcome;
        v.payout_yes_wad = price.clone();
        save(&env, &v);
        ResolutionSynced {
            market_id,
            outcome: state.final_outcome,
            payout_yes_wad: price.clone(),
            snapshot_id: state.snapshot_id,
            outstanding_sets: v.outstanding_sets,
        }
        .publish(&env);
        Ok(price)
    }

    pub fn view_redeem_value(
        env: Env,
        market_id: BytesN<32>,
        yes_atoms: U256,
        no_atoms: U256,
    ) -> Result<U256, Error> {
        value(&env, &read(&env, &market_id)?, &yes_atoms, &no_atoms)
    }

    pub fn redeem(
        env: Env,
        market_id: BytesN<32>,
        owner: Address,
        receiver: Address,
        yes_atoms: u64,
        no_atoms: u64,
    ) -> Result<u64, Error> {
        owner.require_auth();
        if yes_atoms == 0 && no_atoms == 0 {
            return Err(Error::ZeroAmount);
        }
        let mut v = read(&env, &market_id)?;
        let n = value(
            &env,
            &v,
            &U256::from_u128(&env, yes_atoms.into()),
            &U256::from_u128(&env, no_atoms.into()),
        )?;
        let paid = n
            .to_u128()
            .and_then(|n| u64::try_from(n).ok())
            .ok_or(Error::Overflow)?;
        v.total_redeemed_atoms = v
            .total_redeemed_atoms
            .checked_add(paid.into())
            .filter(|n| *n <= v.outstanding_sets)
            .ok_or(Error::Overflow)?;
        burn_and_pay(&env, &v, &owner, &receiver, yes_atoms, no_atoms, paid)?;
        save(&env, &v);
        Redeemed {
            market_id,
            owner,
            receiver,
            yes_atoms,
            no_atoms,
            paid,
        }
        .publish(&env);
        Ok(paid)
    }
}
