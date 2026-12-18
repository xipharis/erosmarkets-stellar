//! Trust is pinned at halt. The guardian can remove authority from a pinned
//! set, but cannot add a new signer or substitute a new venue.
use crate::*;
use eros_interfaces::AssertionVenueClient;
use soroban_sdk::{contractevent, contractimpl, symbol_short, Address, BytesN, Env, Symbol, Vec};

#[contractevent]
pub struct TrustSetCreated {
    #[topic]
    pub set_id: u32,
    pub production: bool,
}
#[contractevent]
pub struct TrustSetActivated {
    #[topic]
    pub set_id: u32,
}
#[contractevent]
pub struct TrustSetRevoked {
    #[topic]
    pub set_id: u32,
    #[topic]
    pub role: Symbol,
    pub key: Option<BytesN<32>>,
}
#[contractevent]
pub struct WatchdogHeartbeat {
    #[topic]
    pub watchdog: Address,
    pub at: u64,
}
#[contractevent]
pub struct SimRelayerSet {
    #[topic]
    pub relayer: Address,
    pub allowed: bool,
}
#[contractevent]
pub struct ProductionLocked {
    pub set_id: u32,
}

fn valid_signers(e: &Env, keys: &Vec<Id>, threshold: u32) -> bool {
    if keys.len() > 16 || threshold == 0 || threshold > keys.len() || threshold > 6 {
        return false;
    }
    let mut last = zero(e);
    for k in keys.iter() {
        if k <= last {
            return false;
        }
        last = k;
    }
    true
}

fn watchdog(e: &Env, key: &Address) -> Watchdog {
    get(e, &Key::Watchdog(key.clone())).unwrap_or_default()
}

fn store_revoked(e: &Env, id: u32, set: &TrustSet, role: Symbol, key: Option<Id>) {
    put(e, &Key::Set(id), set);
    TrustSetRevoked {
        set_id: id,
        role,
        key,
    }
    .publish(e);
}

fn revoke(e: &Env, id: u32, key: Id, role: Symbol) -> Res<()> {
    cfg(e).guardian.require_auth();
    let mut s = trust(e, id)?;
    let (members, revoked, err) = if role == symbol_short!("committee") {
        (
            &s.cfg.committee,
            &mut s.revoked_members,
            Error::NotCommitteeMember,
        )
    } else if role == symbol_short!("reporter") {
        (
            &s.cfg.reporters,
            &mut s.revoked_reporters,
            Error::NotReporter,
        )
    } else {
        (
            &s.cfg.workflow_ids,
            &mut s.revoked_workflows,
            Error::WrongWorkflow,
        )
    };
    if !members.contains(&key) {
        return Err(err);
    }
    if !revoked.contains(&key) {
        revoked.push_back(key.clone());
    }
    store_revoked(e, id, &s, role, Some(key));
    Ok(())
}

#[contractimpl]
impl Oracle {
    pub fn create_trust_set(env: Env, t: TrustSetInput) -> Result<u32, Error> {
        let mut c = governed(&env);
        if !t.production && !c.sim_mode {
            return Err(Error::SimModeOff);
        }
        if t.workflow_ids.is_empty()
            || t.workflow_ids.len() > 2
            || t.workflow_ids.contains(zero(&env))
            || t.runner_attestor == zero(&env)
            || !valid_signers(&env, &t.committee, t.threshold)
            || !valid_signers(&env, &t.reporters, t.report_threshold)
            || AssertionVenueClient::new(&env, &t.venue).bond_currency() != c.token
        {
            return Err(Error::BadTrustSet);
        }
        let set_id = inc(c.trust_set_count)?;
        c.trust_set_count = set_id;
        save_cfg(&env, &c);
        let mut w = watchdog(&env, &t.watchdog);
        w.sets = inc(w.sets)?;
        put(&env, &Key::Watchdog(t.watchdog.clone()), &w);
        let production = t.production;
        let set = TrustSet {
            cfg: t,
            created_at: env.ledger().timestamp(),
            revoked_workflows: Vec::new(&env),
            revoked_reporters: Vec::new(&env),
            revoked_members: Vec::new(&env),
            attestor_revoked: false,
            watchdog_revoked: false,
        };
        put(&env, &Key::Set(set_id), &set);
        TrustSetCreated { set_id, production }.publish(&env);
        Ok(set_id)
    }

    pub fn activate_trust_set(env: Env, set_id: u32) -> Result<(), Error> {
        let mut c = governed(&env);
        let s = trust(&env, set_id)?;
        if !c.sim_mode && !s.cfg.production {
            return Err(Error::SimModeOff);
        }
        c.active_trust_set_id = set_id;
        save_cfg(&env, &c);
        TrustSetActivated { set_id }.publish(&env);
        Ok(())
    }

    pub fn trust_set(env: Env, set_id: u32) -> Result<TrustSet, Error> {
        trust(&env, set_id)
    }
    pub fn revoke_workflow_id(env: Env, set_id: u32, workflow_id: BytesN<32>) -> Result<(), Error> {
        revoke(&env, set_id, workflow_id, symbol_short!("workflow"))
    }
    pub fn revoke_reporter(env: Env, set_id: u32, reporter: BytesN<32>) -> Result<(), Error> {
        revoke(&env, set_id, reporter, symbol_short!("reporter"))
    }
    pub fn revoke_committee_member(env: Env, set_id: u32, member: BytesN<32>) -> Result<(), Error> {
        revoke(&env, set_id, member, symbol_short!("committee"))
    }
    pub fn revoke_attestor(env: Env, set_id: u32) -> Result<(), Error> {
        cfg(&env).guardian.require_auth();
        let mut s = trust(&env, set_id)?;
        s.attestor_revoked = true;
        store_revoked(
            &env,
            set_id,
            &s,
            symbol_short!("attestor"),
            Some(s.cfg.runner_attestor.clone()),
        );
        Ok(())
    }

    pub fn revoke_watchdog(env: Env, set_id: u32) -> Result<(), Error> {
        cfg(&env).guardian.require_auth();
        let mut s = trust(&env, set_id)?;
        if !s.watchdog_revoked {
            let mut w = watchdog(&env, &s.cfg.watchdog);
            w.sets = w.sets.checked_sub(1).ok_or(Error::Overflow)?;
            put(&env, &Key::Watchdog(s.cfg.watchdog.clone()), &w);
            s.watchdog_revoked = true;
            store_revoked(&env, set_id, &s, symbol_short!("watchdog"), None);
        }
        Ok(())
    }

    pub fn watchdog_heartbeat(env: Env, watchdog_key: Address) -> Result<(), Error> {
        watchdog_key.require_auth();
        let mut w = watchdog(&env, &watchdog_key);
        if w.sets == 0 {
            return Err(Error::Unauthorized);
        }
        w.last_heartbeat = env.ledger().timestamp();
        put(&env, &Key::Watchdog(watchdog_key.clone()), &w);
        WatchdogHeartbeat {
            watchdog: watchdog_key,
            at: w.last_heartbeat,
        }
        .publish(&env);
        Ok(())
    }

    pub fn watchdog(env: Env, watchdog_key: Address) -> Watchdog {
        watchdog(&env, &watchdog_key)
    }

    pub fn set_sim_relayer(env: Env, relayer: Address, allowed: bool) -> Result<(), Error> {
        if !governed(&env).sim_mode {
            return Err(Error::SimModeOff);
        }
        put(&env, &Key::Relayer(relayer.clone()), &allowed);
        SimRelayerSet { relayer, allowed }.publish(&env);
        Ok(())
    }

    pub fn lock_production(env: Env) -> Result<(), Error> {
        let mut c = governed(&env);
        let set_id = c.active_trust_set_id;
        let s = trust(&env, set_id).map_err(|_| Error::ProductionSetRequired)?;
        if !s.cfg.production
            || Self::cre_forwarder(env.clone(), set_id).is_some()
            || !s
                .cfg
                .workflow_ids
                .iter()
                .any(|id| !s.revoked_workflows.contains(id))
            || s.cfg
                .reporters
                .len()
                .saturating_sub(s.revoked_reporters.len())
                < s.cfg.report_threshold
        {
            return Err(Error::ProductionSetRequired);
        }
        c.sim_mode = false;
        save_cfg(&env, &c);
        ProductionLocked { set_id }.publish(&env);
        Ok(())
    }
}
