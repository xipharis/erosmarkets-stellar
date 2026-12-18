//! Chainlink Stellar mock forwarder v1. No DON verification. Only a testnet
//! simulation trust set can opt in, with its own signed payload authorization.
use crate::*;
use soroban_sdk::{
    contractevent, contractimpl, contracttype,
    xdr::{FromXdr, ToXdr},
    Address, Bytes, BytesN, Env, Vec,
};

pub const CRE_TESTNET: &str = "CC5OVNNU32FQAWHDWIGFUWYRLMPVERESM52S4IYC3MMETI2YDX3N674X";

#[contracttype]
#[derive(Clone)]
struct Binding {
    forwarder: Address,
    suffix: BytesN<32>,
}

#[contractevent]
pub struct CreBound {
    #[topic]
    pub set_id: u32,
    pub forwarder: Address,
    pub metadata_suffix: BytesN<32>,
}

fn binding(e: &Env, id: u32) -> Option<Binding> {
    get(e, &Key::Cre(id))
}

#[contractimpl]
impl Oracle {
    /// Raw metadata suffix is the ten-byte workflow name, twenty-byte
    /// workflow owner and two-byte report id, in wire order.
    pub fn create_cre_trust_set(
        env: Env,
        t: TrustSetInput,
        metadata_suffix: BytesN<32>,
    ) -> Result<u32, Error> {
        if !registry::is_testnet(&env) {
            return Err(Error::WrongNetwork);
        }
        let suffix = metadata_suffix.to_bytes();
        if t.production
            || suffix.slice(..10) == Bytes::from_array(&env, &[0; 10])
            || suffix.slice(10..30) == Bytes::from_array(&env, &[0; 20])
        {
            return Err(Error::BadTrustSet);
        }
        let set_id = Self::create_trust_set(env.clone(), t)?;
        let forwarder = Address::from_str(&env, CRE_TESTNET);
        put(
            &env,
            &Key::Cre(set_id),
            &Binding {
                forwarder: forwarder.clone(),
                suffix: metadata_suffix.clone(),
            },
        );
        CreBound {
            set_id,
            forwarder,
            metadata_suffix,
        }
        .publish(&env);
        Ok(set_id)
    }

    pub fn cre_metadata_suffix(env: Env, set_id: u32) -> Option<BytesN<32>> {
        binding(&env, set_id).map(|b| b.suffix)
    }

    pub fn cre_forwarder(env: Env, set_id: u32) -> Option<Address> {
        binding(&env, set_id).map(|b| b.forwarder)
    }

    /// Chainlink strips the 45-byte forwarder header. The next 64 bytes
    /// carry workflow ID, name, owner and report ID. The payload is one
    /// canonical XDR ScVal vector. Bind the explicit domain before accepting it.
    pub fn on_report(
        env: Env,
        sender: Address,
        metadata: Bytes,
        payload: Bytes,
    ) -> Result<(), Error> {
        if !registry::is_testnet(&env) {
            return Err(Error::WrongNetwork);
        }
        if !cfg(&env).sim_mode {
            return Err(Error::SimModeOff);
        }
        if sender != Address::from_str(&env, CRE_TESTNET) {
            return Err(Error::Unauthorized);
        }
        sender.require_auth();
        if metadata.len() != 64 || payload.len() > 8192 {
            return Err(Error::BadReport);
        }
        type V1 = (u32, BytesN<32>, Address, Report, Vec<Signature>);
        let decoded = V1::from_xdr(&env, &payload).map_err(|_| Error::BadReport)?;
        if decoded.0 != 1
            || decoded.1 != env.ledger().network_id()
            || decoded.2 != env.current_contract_address()
            || (&decoded).to_xdr(&env) != payload
        {
            return Err(Error::BadReport);
        }
        let (_, _, _, report, signatures) = decoded;
        let bound = binding(&env, report.trust_set_id).ok_or(Error::BadTrustSet)?;
        if sender != bound.forwarder {
            return Err(Error::Unauthorized);
        }
        let suffix = bound.suffix.to_bytes();
        if metadata.slice(..32) != report.workflow_id.to_bytes()
            || metadata.slice(32..42) != suffix.slice(..10)
            || metadata.slice(42..62) != suffix.slice(10..30)
            || metadata.slice(62..) != suffix.slice(30..)
        {
            return Err(Error::WrongWorkflow);
        }
        proposals::accept_report(env, report, signatures)
    }
}
