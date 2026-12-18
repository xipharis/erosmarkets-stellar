//! Six-decimal transferable YES and NO. Only the issuing vault mints, and
//! burning requires the holder's authorization or a live allowance.
use crate::*;
use soroban_sdk::{contractevent, token::TokenInterface, MuxedAddress, String};

#[contracttype]
#[derive(Clone, Default)]
struct Allowance {
    amount: i128,
    until: u32,
}

#[contractevent(topics = ["approve"], data_format = "vec")]
struct Approved {
    #[topic]
    from: Address,
    #[topic]
    spender: Address,
    amount: i128,
    live_until_ledger: u32,
}
#[contractevent(topics = ["transfer"])]
struct Transferred {
    #[topic]
    from: Address,
    #[topic]
    to: Address,
    amount: i128,
    to_muxed_id: Option<u64>,
}
#[contractevent(topics = ["burn"], data_format = "single-value")]
struct Burned {
    #[topic]
    from: Address,
    amount: i128,
}
#[contractevent(topics = ["mint"], data_format = "single-value")]
struct Minted {
    #[topic]
    to: Address,
    amount: i128,
}

fn info(e: &Env) -> Res<TokenInfo> {
    renew(e);
    e.storage()
        .instance()
        .get(&Key::Token)
        .ok_or(Error::WrongInstance)
}

fn check(amount: i128) -> Res<()> {
    if amount < 0 {
        Err(Error::BadAmount)
    } else {
        Ok(())
    }
}

fn balance(e: &Env, a: &Address) -> i128 {
    get(e, &Key::Balance(a.clone())).unwrap_or(0)
}

fn debit(e: &Env, from: &Address, amount: i128) -> Res<()> {
    check(amount)?;
    let n = balance(e, from)
        .checked_sub(amount)
        .filter(|x| *x >= 0)
        .ok_or(Error::InsufficientBalance)?;
    put(e, &Key::Balance(from.clone()), &n);
    Ok(())
}

fn credit(e: &Env, to: &Address, amount: i128) -> Res<()> {
    let n = balance(e, to).checked_add(amount).ok_or(Error::Overflow)?;
    put(e, &Key::Balance(to.clone()), &n);
    Ok(())
}

fn allowance(e: &Env, k: &Key) -> Allowance {
    get::<Allowance>(e, k)
        .filter(|a| a.until >= e.ledger().sequence())
        .unwrap_or_default()
}

fn spend(e: &Env, from: &Address, spender: Address, amount: i128) -> Res<()> {
    spender.require_auth();
    check(amount)?;
    let k = Key::Allowance(from.clone(), spender);
    let mut a = allowance(e, &k);
    a.amount = a
        .amount
        .checked_sub(amount)
        .filter(|x| *x >= 0)
        .ok_or(Error::InsufficientAllowance)?;
    put(e, &k, &a);
    Ok(())
}

fn send(e: &Env, from: Address, to: Address, to_muxed_id: Option<u64>, amount: i128) -> Res<()> {
    info(e)?;
    debit(e, &from, amount)?;
    credit(e, &to, amount)?;
    Transferred {
        from,
        to,
        amount,
        to_muxed_id,
    }
    .publish(e);
    Ok(())
}

fn burn(e: &Env, from: Address, amount: i128) -> Res<()> {
    info(e)?;
    debit(e, &from, amount)?;
    let supply = get::<i128>(e, &Key::Supply)
        .unwrap_or(0)
        .checked_sub(amount)
        .filter(|x| *x >= 0)
        .ok_or(Error::Overflow)?;
    put(e, &Key::Supply, &supply);
    Burned { from, amount }.publish(e);
    Ok(())
}

#[contractimpl]
impl Native {
    pub fn token_info(env: Env) -> Result<TokenInfo, Error> {
        info(&env)
    }

    pub fn total_supply(env: Env) -> Result<i128, Error> {
        info(&env)?;
        Ok(get(&env, &Key::Supply).unwrap_or(0))
    }

    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        info(&env)?.issuer.require_auth();
        check(amount)?;
        let supply = get::<i128>(&env, &Key::Supply)
            .unwrap_or(0)
            .checked_add(amount)
            .ok_or(Error::Overflow)?;
        put(&env, &Key::Supply, &supply);
        credit(&env, &to, amount)?;
        Minted { to, amount }.publish(&env);
        Ok(())
    }
}

#[contractimpl]
impl TokenInterface for Native {
    fn decimals(env: Env) -> u32 {
        ok(&env, info(&env));
        6
    }
    fn name(env: Env) -> String {
        let yes = ok(&env, info(&env)).yes;
        String::from_str(&env, if yes { "Eros YES" } else { "Eros NO" })
    }
    fn symbol(env: Env) -> String {
        let yes = ok(&env, info(&env)).yes;
        String::from_str(&env, if yes { "YES" } else { "NO" })
    }
    fn balance(env: Env, id: Address) -> i128 {
        ok(&env, info(&env));
        balance(&env, &id)
    }
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        ok(&env, info(&env));
        allowance(&env, &Key::Allowance(from, spender)).amount
    }
    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        ok(&env, info(&env));
        from.require_auth();
        ok(&env, check(amount));
        if amount != 0 && live_until_ledger < env.ledger().sequence() {
            soroban_sdk::panic_with_error!(&env, Error::BadExpiry);
        }
        put(
            &env,
            &Key::Allowance(from.clone(), spender.clone()),
            &Allowance {
                amount,
                until: live_until_ledger,
            },
        );
        Approved {
            from,
            spender,
            amount,
            live_until_ledger,
        }
        .publish(&env);
    }
    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        ok(&env, send(&env, from, to.address(), to.id(), amount));
    }
    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        ok(&env, spend(&env, &from, spender, amount));
        ok(&env, send(&env, from, to, None, amount));
    }
    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        ok(&env, burn(&env, from, amount));
    }
    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        ok(&env, spend(&env, &from, spender, amount));
        ok(&env, burn(&env, from, amount));
    }
}
