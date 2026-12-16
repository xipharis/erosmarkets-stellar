//! Conversions between Soroban host types and the pure crates' types.

use eros_math::{I256, U256};
use eros_risk::Addr;
use soroban_sdk::address_payload::AddressPayload;
use soroban_sdk::{Address, Bytes, Env};

pub fn u256(env: &Env, v: U256) -> soroban_sdk::U256 {
    soroban_sdk::U256::from_be_bytes(env, &Bytes::from_array(env, &v.to_be_bytes()))
}

pub fn i256(env: &Env, v: I256) -> soroban_sdk::I256 {
    soroban_sdk::I256::from_be_bytes(env, &Bytes::from_array(env, &v.to_be_bytes()))
}

pub fn from_u256(v: &soroban_sdk::U256) -> U256 {
    let mut b = [0u8; 32];
    v.to_be_bytes().copy_into_slice(&mut b);
    U256::from_be_bytes(b)
}

/// The 32-byte key the engine knows an address by: an account's ed25519 key or a contract's id.
/// The vault records which address a key stands for when that address first signs, and refuses a
/// second one. `None` for an address kind this SDK does not know.
pub fn key_of(a: &Address) -> Option<Addr> {
    match a.to_payload()? {
        AddressPayload::AccountIdPublicKeyEd25519(k) | AddressPayload::ContractIdHash(k) => {
            Some(k.to_array())
        }
    }
}
